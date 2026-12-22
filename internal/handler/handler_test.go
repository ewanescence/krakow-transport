package handler

import (
	"bufio"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"testing/fstest"
	"time"

	"github.com/ewanescence/krakow-transport/internal/db"
	"github.com/ewanescence/krakow-transport/internal/realtime"
)

func setupTestServer(t *testing.T) http.Handler {
	t.Helper()
	store, err := db.OpenSQLite(filepath.Join(t.TempDir(), "api.db"))
	if err != nil {
		t.Fatalf("OpenSQLite failed: %v", err)
	}
	t.Cleanup(func() { _ = store.Close() })

	err = store.ReplaceFeed(context.Background(), "T", db.FeedMeta{ETag: "v1"}, func(w db.FeedWriter) error {
		_ = w.InsertRoute(db.RouteRecord{Feed: "T", RouteID: "r50", ShortName: "50", RouteType: 0, Mode: "tram", Operator: "MPK Kraków"})
		_ = w.InsertStop(db.StopRecord{Feed: "T", StopID: "s1", Name: "Rondo Mogilskie", Lat: 50.065, Lon: 19.958})
		_ = w.InsertStop(db.StopRecord{Feed: "T", StopID: "s2", Name: "Kurdwanów P+R", Lat: 50.008, Lon: 19.953})
		_ = w.InsertCalendar(db.CalendarRecord{Feed: "T", ServiceID: "svc", Monday: 1, Tuesday: 1, Wednesday: 1, Thursday: 1, Friday: 1, Saturday: 1, Sunday: 1, StartDate: "20260101", EndDate: "20271231"})
		_ = w.InsertTrip(db.TripRecord{Feed: "T", TripID: "t1", RouteID: "r50", ServiceID: "svc", DirectionID: 0, Headsign: "Kurdwanów P+R"})
		_ = w.InsertStopTime(db.StopTimeRecord{Feed: "T", TripID: "t1", StopSeq: 1, StopID: "s1", ArrivalSec: 12 * 3600, DepartureSec: 12 * 3600})
		_ = w.InsertStopTime(db.StopTimeRecord{Feed: "T", TripID: "t1", StopSeq: 2, StopID: "s2", ArrivalSec: 12*3600 + 1200, DepartureSec: 12*3600 + 1200})
		return nil
	})
	if err != nil {
		t.Fatalf("ReplaceFeed failed: %v", err)
	}

	rt := realtime.NewService(store, "https://unused.test", 90*time.Second, realtime.NewHub(), nil)
	staticFS := fstest.MapFS{
		"index.html": {Data: []byte("<html>ok</html>")},
		"sw.js":      {Data: []byte("// sw")},
	}
	return NewServer(store, rt, staticFS, nil)
}

func TestAPIEndpoints(t *testing.T) {
	h := setupTestServer(t)

	// /healthz
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/healthz", nil))
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"ready":true`) {
		t.Fatalf("unexpected /healthz: %d %s", rec.Code, rec.Body.String())
	}

	// /api/lines
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/lines", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("unexpected /api/lines: %d", rec.Code)
	}
	var linesResp struct {
		Lines []db.LineSummary `json:"lines"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &linesResp); err != nil || len(linesResp.Lines) != 1 {
		t.Fatalf("unexpected lines payload: %v %s", err, rec.Body.String())
	}
	if len(linesResp.Lines[0].StopNames) != 2 {
		t.Fatalf("expected 2 stopNames on line 50, got %+v", linesResp.Lines[0].StopNames)
	}

	// /api/network
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/network", nil))
	if rec.Code != http.StatusOK || rec.Header().Get("Cache-Control") != "public, max-age=300" {
		t.Fatalf("unexpected /api/network: %d %q %s", rec.Code, rec.Header().Get("Cache-Control"), rec.Body.String())
	}
	var netResp struct {
		Lines []db.NetworkLine `json:"lines"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &netResp); err != nil || len(netResp.Lines) != 1 || netResp.Lines[0].ShortName != "50" || len(netResp.Lines[0].Coordinates) < 2 {
		t.Fatalf("unexpected network payload: %v %s", err, rec.Body.String())
	}

	// /api/lines/T/r50
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/lines/T/r50", nil))
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), "Rondo Mogilskie") {
		t.Fatalf("unexpected line detail: %d %s", rec.Code, rec.Body.String())
	}

	// /api/lines/T/r50/schedule
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/lines/T/r50/schedule?direction=0&stopId=s1&day=weekday", nil))
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"timetable"`) {
		t.Fatalf("unexpected schedule: %d %s", rec.Code, rec.Body.String())
	}

	// /api/vehicles
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/vehicles", nil))
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"vehicles"`) {
		t.Fatalf("unexpected vehicles: %d %s", rec.Code, rec.Body.String())
	}

	// /sw.js should have no-cache
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/sw.js", nil))
	if rec.Code != http.StatusOK || rec.Header().Get("Cache-Control") != "no-cache" {
		t.Fatalf("unexpected sw.js response: %d %q", rec.Code, rec.Header().Get("Cache-Control"))
	}
}

func TestEventsSSEBypassesGzip(t *testing.T) {
	h := setupTestServer(t)

	ctx, cancel := context.WithCancel(context.Background())
	req := httptest.NewRequest(http.MethodGet, "/api/events", nil).WithContext(ctx)
	req.Header.Set("Accept-Encoding", "gzip")
	rec := httptest.NewRecorder()

	done := make(chan struct{})
	go func() {
		defer close(done)
		h.ServeHTTP(rec, req)
	}()

	time.Sleep(50 * time.Millisecond)
	cancel()
	<-done

	if enc := rec.Header().Get("Content-Encoding"); enc != "" {
		t.Fatalf("SSE must not be gzip encoded, got %q", enc)
	}
	if ct := rec.Header().Get("Content-Type"); ct != "text/event-stream" {
		t.Fatalf("expected text/event-stream, got %q", ct)
	}
	sc := bufio.NewScanner(strings.NewReader(rec.Body.String()))
	if !sc.Scan() || sc.Text() != "event: vehicles" {
		t.Fatalf("expected initial SSE event: vehicles, got %q", rec.Body.String())
	}
}
