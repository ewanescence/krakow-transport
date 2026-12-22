package handler

import (
	"compress/gzip"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log/slog"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/ewanescence/krakow-transport/internal/db"
	"github.com/ewanescence/krakow-transport/internal/realtime"
)

// Server wires HTTP routes for the JSON API, SSE stream, and embedded static PWA.
type Server struct {
	store     db.Store
	rt        *realtime.Service
	staticFS  fs.FS
	logger    *slog.Logger
	warsawLoc *time.Location
	nowFn     func() time.Time
}

// NewServer constructs the HTTP handler tree with middleware.
func NewServer(store db.Store, rt *realtime.Service, staticFS fs.FS, logger *slog.Logger) http.Handler {
	if logger == nil {
		logger = slog.Default()
	}
	loc, err := time.LoadLocation("Europe/Warsaw")
	if err != nil {
		loc = time.FixedZone("CET", 3600)
	}
	s := &Server{
		store:     store,
		rt:        rt,
		staticFS:  staticFS,
		logger:    logger,
		warsawLoc: loc,
		nowFn:     func() time.Time { return time.Now().In(loc) },
	}

	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", s.handleHealth)
	mux.HandleFunc("GET /api/lines", s.handleLines)
	mux.HandleFunc("GET /api/network", s.handleNetwork)
	mux.HandleFunc("GET /api/lines/{feed}/{routeId}", s.handleLineDetail)
	mux.HandleFunc("GET /api/lines/{feed}/{routeId}/schedule", s.handleSchedule)
	mux.HandleFunc("GET /api/vehicles", s.handleVehicles)
	mux.HandleFunc("GET /api/events", s.handleEvents)
	mux.Handle("GET /", s.staticHandler())

	return s.recoverMiddleware(s.securityHeaders(s.gzipMiddleware(s.logMiddleware(mux))))
}

func (s *Server) handleHealth(w http.ResponseWriter, r *http.Request) {
	metas, err := s.store.ListFeedMeta(r.Context())
	if err != nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]any{"status": "error", "error": err.Error()})
		return
	}
	rtStatus := s.rt.Status()
	status := "ok"
	ready := false
	for _, m := range metas {
		if m.RouteCount > 0 {
			ready = true
			break
		}
	}
	if !ready {
		status = "syncing"
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"status":   status,
		"ready":    ready,
		"static":   metas,
		"realtime": rtStatus,
	})
}

func (s *Server) handleLines(w http.ResponseWriter, r *http.Request) {
	lines, err := s.store.ListLines(r.Context())
	if err != nil {
		s.logger.Error("list lines failed", "err", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to load lines"})
		return
	}
	counts := s.rt.ActiveCounts()
	alertSet := s.rt.AlertLines()
	for i := range lines {
		key := lines[i].Feed + ":" + lines[i].RouteID
		lines[i].ActiveVehicles = counts[key]
		lines[i].HasAlerts = alertSet[key]
	}
	w.Header().Set("Cache-Control", "no-cache")
	writeJSON(w, http.StatusOK, map[string]any{"lines": lines})
}

func (s *Server) handleNetwork(w http.ResponseWriter, r *http.Request) {
	lines, err := s.store.GetNetworkMap(r.Context())
	if err != nil {
		s.logger.Error("network map failed", "err", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to load network map"})
		return
	}
	w.Header().Set("Cache-Control", "public, max-age=300")
	writeJSON(w, http.StatusOK, map[string]any{"lines": lines})
}

func (s *Server) handleLineDetail(w http.ResponseWriter, r *http.Request) {
	feed := strings.ToUpper(r.PathValue("feed"))
	routeID := r.PathValue("routeId")
	if !isValidFeed(feed) || routeID == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid feed or routeId"})
		return
	}

	detail, err := s.store.GetLineDetail(r.Context(), feed, routeID, s.nowFn())
	if errors.Is(err, db.ErrNotFound) {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "line not found"})
		return
	}
	if err != nil {
		s.logger.Error("line detail failed", "feed", feed, "routeId", routeID, "err", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to load line detail"})
		return
	}

	vehicles := s.rt.VehiclesByLine(feed, routeID)
	alerts := s.rt.AlertsByLine(feed, routeID)
	detail.Line.ActiveVehicles = len(vehicles)
	detail.Line.HasAlerts = len(alerts) > 0

	w.Header().Set("Cache-Control", "no-cache")
	writeJSON(w, http.StatusOK, map[string]any{
		"line":       detail.Line,
		"directions": detail.Directions,
		"shapes":     detail.Shapes,
		"vehicles":   vehicles,
		"alerts":     alerts,
	})
}

func (s *Server) handleSchedule(w http.ResponseWriter, r *http.Request) {
	feed := strings.ToUpper(r.PathValue("feed"))
	routeID := r.PathValue("routeId")
	if !isValidFeed(feed) || routeID == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid feed or routeId"})
		return
	}

	q := r.URL.Query()
	stopID := q.Get("stopId")
	if stopID == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "stopId is required"})
		return
	}
	dirID := 0
	if rawDir := q.Get("direction"); rawDir != "" {
		parsed, err := strconv.Atoi(rawDir)
		if err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid direction"})
			return
		}
		dirID = parsed
	}
	dayType := strings.ToLower(q.Get("day"))
	switch dayType {
	case "", "today":
		dayType = "today"
	case "weekday", "saturday", "sunday":
	default:
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid day type"})
		return
	}

	now := s.nowFn()
	sched, err := s.store.GetStopSchedule(r.Context(), feed, routeID, dirID, stopID, dayType, now)
	if errors.Is(err, db.ErrNotFound) {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "stop not found"})
		return
	}
	if err != nil {
		s.logger.Error("schedule query failed", "feed", feed, "routeId", routeID, "stopId", stopID, "err", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to load schedule"})
		return
	}
	if dayType == "today" && len(sched.Upcoming) > 0 {
		sched.Upcoming = s.rt.ApplyLiveDelays(feed, sched.Upcoming, now)
	}

	w.Header().Set("Cache-Control", "no-cache")
	writeJSON(w, http.StatusOK, sched)
}

func (s *Server) handleVehicles(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-cache")
	writeJSON(w, http.StatusOK, s.rt.Snapshot())
}

func (s *Server) handleEvents(w http.ResponseWriter, r *http.Request) {
	flusher, ok := w.(http.Flusher)
	if !ok {
		http.Error(w, "streaming unsupported", http.StatusInternalServerError)
		return
	}

	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache, no-transform")
	w.Header().Set("Connection", "keep-alive")
	w.Header().Set("X-Accel-Buffering", "no")

	ch, unsub := s.rt.Hub().Subscribe()
	defer unsub()

	// Send initial snapshot immediately upon connection.
	if initData, err := json.Marshal(s.rt.Snapshot()); err == nil {
		if _, err := fmt.Fprintf(w, "event: vehicles\ndata: %s\n\n", initData); err != nil {
			return
		}
		flusher.Flush()
	}

	keepalive := time.NewTicker(25 * time.Second)
	defer keepalive.Stop()

	ctx := r.Context()
	for {
		select {
		case <-ctx.Done():
			return
		case payload, open := <-ch:
			if !open {
				return
			}
			if _, err := fmt.Fprintf(w, "event: vehicles\ndata: %s\n\n", payload); err != nil {
				return
			}
			flusher.Flush()
		case <-keepalive.C:
			if _, err := io.WriteString(w, ": keepalive\n\n"); err != nil {
				return
			}
			flusher.Flush()
		}
	}
}

func (s *Server) staticHandler() http.Handler {
	fileServer := http.FileServer(http.FS(s.staticFS))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		p := r.URL.Path
		switch {
		case strings.HasPrefix(p, "/vendor/"):
			w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
		case p == "/" || p == "/index.html" || p == "/sw.js" || p == "/manifest.webmanifest" ||
			strings.HasPrefix(p, "/css/") || strings.HasPrefix(p, "/js/"):
			w.Header().Set("Cache-Control", "no-cache")
		case strings.HasPrefix(p, "/icons/"):
			w.Header().Set("Cache-Control", "public, max-age=3600")
		}
		fileServer.ServeHTTP(w, r)
	})
}

func (s *Server) securityHeaders(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Referrer-Policy", "no-referrer")
		w.Header().Set("X-Frame-Options", "DENY")
		next.ServeHTTP(w, r)
	})
}

func (s *Server) recoverMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		defer func() {
			if rec := recover(); rec != nil {
				s.logger.Error("http panic recovered", "path", r.URL.Path, "panic", rec)
				http.Error(w, http.StatusText(http.StatusInternalServerError), http.StatusInternalServerError)
			}
		}()
		next.ServeHTTP(w, r)
	})
}

func (s *Server) logMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		next.ServeHTTP(w, r)
		if r.URL.Path == "/healthz" || r.URL.Path == "/api/events" {
			return
		}
		if strings.HasPrefix(r.URL.Path, "/api/") {
			s.logger.Debug("api request", "method", r.Method, "path", r.URL.Path, "duration", time.Since(start).Round(time.Millisecond))
		}
	})
}

type gzipResponseWriter struct {
	http.ResponseWriter
	gz *gzip.Writer
}

func (g *gzipResponseWriter) Write(p []byte) (int, error) {
	return g.gz.Write(p)
}

func (g *gzipResponseWriter) Flush() {
	_ = g.gz.Flush()
	if f, ok := g.ResponseWriter.(http.Flusher); ok {
		f.Flush()
	}
}

func (s *Server) gzipMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// Never buffer or gzip SSE streams or binary/already-compressed files.
		if r.URL.Path == "/api/events" || !strings.Contains(r.Header.Get("Accept-Encoding"), "gzip") || strings.HasSuffix(r.URL.Path, ".png") {
			next.ServeHTTP(w, r)
			return
		}
		w.Header().Set("Content-Encoding", "gzip")
		w.Header().Add("Vary", "Accept-Encoding")
		gz := gzip.NewWriter(w)
		defer gz.Close()
		next.ServeHTTP(&gzipResponseWriter{ResponseWriter: w, gz: gz}, r)
	})
}

func isValidFeed(feed string) bool {
	return feed == "T" || feed == "A" || feed == "M"
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

// WaitReady is unused by handlers; kept only for helper clarity if needed by tests.
var _ = context.Background
