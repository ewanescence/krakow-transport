package gtfs

import (
	"archive/zip"
	"context"
	"encoding/csv"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/ewanescence/krakow-transport/internal/db"
)

// FeedSpec describes one ZTP Kraków static GTFS ZIP feed.
type FeedSpec struct {
	Feed     string // "T", "A", or "M"
	Filename string
	Mode     string // "tram" or "bus"
	Operator string
}

// DefaultFeeds lists ZTP Kraków's three official static GTFS archives.
var DefaultFeeds = []FeedSpec{
	{Feed: "T", Filename: "GTFS_KRK_T.zip", Mode: "tram", Operator: "MPK Kraków"},
	{Feed: "A", Filename: "GTFS_KRK_A.zip", Mode: "bus", Operator: "MPK Kraków"},
	{Feed: "M", Filename: "GTFS_KRK_M.zip", Mode: "bus", Operator: "Mobilis"},
}

// Syncer downloads ZTP static GTFS ZIPs conditionally and imports them into Store.
type Syncer struct {
	store    db.Store
	baseURL  string
	feeds    []FeedSpec
	client   *http.Client
	tempDir  string
	onSynced func()
	logger   *slog.Logger
}

// NewSyncer creates a new GTFS static feed syncer.
func NewSyncer(store db.Store, baseURL string, onSynced func(), logger *slog.Logger) *Syncer {
	if logger == nil {
		logger = slog.Default()
	}
	return &Syncer{
		store:    store,
		baseURL:  strings.TrimRight(baseURL, "/"),
		feeds:    DefaultFeeds,
		client:   &http.Client{Timeout: 2 * time.Minute},
		onSynced: onSynced,
		logger:   logger,
	}
}

// SetTempDir configures the directory used for temporary GTFS ZIP downloads
// (useful in read-only or FROM scratch containers without /tmp).
func (s *Syncer) SetTempDir(dir string) {
	s.tempDir = dir
}

// RunLoop performs an initial sync (with short retry on failure) and repeats every interval.
func (s *Syncer) RunLoop(ctx context.Context, interval time.Duration) {
	backoff := 15 * time.Second
	for {
		updated, err := s.SyncAll(ctx)
		if err != nil {
			s.logger.Warn("gtfs sync finished with errors", "err", err)
			if !s.hasAllFeeds(ctx) {
				select {
				case <-ctx.Done():
					return
				case <-time.After(backoff):
				}
				if backoff < 2*time.Minute {
					backoff *= 2
				}
				continue
			}
		} else if updated > 0 && s.onSynced != nil {
			s.onSynced()
		}
		backoff = 15 * time.Second

		select {
		case <-ctx.Done():
			return
		case <-time.After(interval):
		}
	}
}

func (s *Syncer) hasAllFeeds(ctx context.Context) bool {
	metas, err := s.store.ListFeedMeta(ctx)
	if err != nil {
		return false
	}
	have := make(map[string]bool, len(metas))
	for _, m := range metas {
		if m.RouteCount > 0 {
			have[m.Feed] = true
		}
	}
	for _, f := range s.feeds {
		if !have[f.Feed] {
			return false
		}
	}
	return true
}

// SyncAll checks and imports all configured feeds, returning how many were updated.
func (s *Syncer) SyncAll(ctx context.Context) (int, error) {
	var updated int
	var errs []string
	for _, spec := range s.feeds {
		changed, err := s.SyncFeed(ctx, spec)
		if err != nil {
			s.logger.Error("gtfs feed sync failed", "feed", spec.Feed, "err", err)
			errs = append(errs, fmt.Sprintf("%s: %v", spec.Feed, err))
			continue
		}
		if changed {
			updated++
		}
	}
	if updated > 0 && s.onSynced != nil {
		s.onSynced()
	}
	if len(errs) > 0 {
		return updated, fmt.Errorf("sync errors: %s", strings.Join(errs, "; "))
	}
	return updated, nil
}

// SyncFeed conditionally downloads a single GTFS ZIP and atomically imports it if changed.
func (s *Syncer) SyncFeed(ctx context.Context, spec FeedSpec) (bool, error) {
	changed, err := s.syncFeedOnce(ctx, spec)
	if err != nil && ctx.Err() == nil {
		s.logger.Warn("retrying gtfs feed sync after transient error", "feed", spec.Feed, "err", err)
		select {
		case <-ctx.Done():
			return false, ctx.Err()
		case <-time.After(2 * time.Second):
		}
		return s.syncFeedOnce(ctx, spec)
	}
	return changed, err
}

func (s *Syncer) syncFeedOnce(ctx context.Context, spec FeedSpec) (bool, error) {
	prev, err := s.store.GetFeedMeta(ctx, spec.Feed)
	if err != nil {
		return false, err
	}

	url := s.baseURL + "/" + spec.Filename
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return false, err
	}
	req.Header.Set("User-Agent", "krakow-transport/1.0 (+https://github.com/ewanescence/krakow-transport)")
	if prev.RouteCount > 0 {
		if prev.ETag != "" {
			req.Header.Set("If-None-Match", prev.ETag)
		}
		if prev.LastModified != "" {
			req.Header.Set("If-Modified-Since", prev.LastModified)
		}
	}

	resp, err := s.client.Do(req)
	if err != nil {
		return false, err
	}
	defer resp.Body.Close()

	if resp.StatusCode == http.StatusNotModified {
		s.logger.Info("gtfs feed up to date", "feed", spec.Feed)
		return false, nil
	}
	if resp.StatusCode != http.StatusOK {
		return false, fmt.Errorf("unexpected status %d from %s", resp.StatusCode, url)
	}

	tmp, err := os.CreateTemp(s.tempDir, "gtfs-"+spec.Feed+"-*.zip")
	if err != nil {
		return false, err
	}
	tmpPath := tmp.Name()
	defer os.Remove(tmpPath)

	if _, err := io.Copy(tmp, resp.Body); err != nil {
		_ = tmp.Close()
		return false, err
	}
	if err := tmp.Close(); err != nil {
		return false, err
	}

	start := time.Now()
	meta := db.FeedMeta{
		Feed:         spec.Feed,
		ETag:         resp.Header.Get("ETag"),
		LastModified: resp.Header.Get("Last-Modified"),
		SyncedAt:     time.Now().UTC().Format(time.RFC3339),
	}
	if err := s.importZip(ctx, tmpPath, spec, meta); err != nil {
		return false, err
	}
	s.logger.Info("gtfs feed synced", "feed", spec.Feed, "duration", time.Since(start).Round(time.Millisecond))
	return true, nil
}

func (s *Syncer) importZip(ctx context.Context, zipPath string, spec FeedSpec, meta db.FeedMeta) error {
	zr, err := zip.OpenReader(zipPath)
	if err != nil {
		return fmt.Errorf("open zip: %w", err)
	}
	defer zr.Close()

	files := make(map[string]*zip.File, len(zr.File))
	for _, f := range zr.File {
		files[strings.ToLower(f.Name)] = f
	}

	return s.store.ReplaceFeed(ctx, spec.Feed, meta, func(w db.FeedWriter) error {
		if err := importCSV(files, "routes.txt", func(col map[string]int, row []string) error {
			routeID := getCol(col, row, "route_id")
			if routeID == "" {
				return nil
			}
			shortName := getCol(col, row, "route_short_name")
			if shortName == "" {
				shortName = routeID
			}
			routeType, _ := strconv.Atoi(getCol(col, row, "route_type"))
			mode := spec.Mode
			if mode == "" {
				if routeType == 0 {
					mode = "tram"
				} else {
					mode = "bus"
				}
			}
			color := strings.TrimPrefix(getCol(col, row, "route_color"), "#")
			return w.InsertRoute(db.RouteRecord{
				Feed:      spec.Feed,
				RouteID:   routeID,
				ShortName: shortName,
				LongName:  getCol(col, row, "route_long_name"),
				RouteType: routeType,
				Mode:      mode,
				IsNight:   IsNightLine(mode, shortName),
				Operator:  spec.Operator,
				Color:     color,
			})
		}); err != nil {
			return err
		}

		if err := importCSV(files, "stops.txt", func(col map[string]int, row []string) error {
			stopID := getCol(col, row, "stop_id")
			if stopID == "" {
				return nil
			}
			lat, err := strconv.ParseFloat(getCol(col, row, "stop_lat"), 64)
			if err != nil {
				return nil
			}
			lon, err := strconv.ParseFloat(getCol(col, row, "stop_lon"), 64)
			if err != nil {
				return nil
			}
			return w.InsertStop(db.StopRecord{
				Feed:   spec.Feed,
				StopID: stopID,
				Code:   getCol(col, row, "stop_code"),
				Name:   getCol(col, row, "stop_name"),
				Lat:    lat,
				Lon:    lon,
			})
		}); err != nil {
			return err
		}

		if err := importOptionalCSV(files, "calendar.txt", func(col map[string]int, row []string) error {
			svcID := getCol(col, row, "service_id")
			if svcID == "" {
				return nil
			}
			atoi := func(name string) int {
				v, _ := strconv.Atoi(getCol(col, row, name))
				return v
			}
			return w.InsertCalendar(db.CalendarRecord{
				Feed:      spec.Feed,
				ServiceID: svcID,
				Monday:    atoi("monday"),
				Tuesday:   atoi("tuesday"),
				Wednesday: atoi("wednesday"),
				Thursday:  atoi("thursday"),
				Friday:    atoi("friday"),
				Saturday:  atoi("saturday"),
				Sunday:    atoi("sunday"),
				StartDate: getCol(col, row, "start_date"),
				EndDate:   getCol(col, row, "end_date"),
			})
		}); err != nil {
			return err
		}

		if err := importOptionalCSV(files, "calendar_dates.txt", func(col map[string]int, row []string) error {
			svcID := getCol(col, row, "service_id")
			date := getCol(col, row, "date")
			if svcID == "" || date == "" {
				return nil
			}
			excType, _ := strconv.Atoi(getCol(col, row, "exception_type"))
			return w.InsertCalendarDate(db.CalendarDateRecord{
				Feed:          spec.Feed,
				ServiceID:     svcID,
				Date:          date,
				ExceptionType: excType,
			})
		}); err != nil {
			return err
		}

		if err := importOptionalCSV(files, "shapes.txt", func(col map[string]int, row []string) error {
			shapeID := getCol(col, row, "shape_id")
			if shapeID == "" {
				return nil
			}
			seq, err := strconv.Atoi(getCol(col, row, "shape_pt_sequence"))
			if err != nil {
				return nil
			}
			lat, err := strconv.ParseFloat(getCol(col, row, "shape_pt_lat"), 64)
			if err != nil {
				return nil
			}
			lon, err := strconv.ParseFloat(getCol(col, row, "shape_pt_lon"), 64)
			if err != nil {
				return nil
			}
			return w.InsertShape(db.ShapeRecord{
				Feed:    spec.Feed,
				ShapeID: shapeID,
				Seq:     seq,
				Lat:     lat,
				Lon:     lon,
			})
		}); err != nil {
			return err
		}

		if err := importCSV(files, "trips.txt", func(col map[string]int, row []string) error {
			tripID := getCol(col, row, "trip_id")
			routeID := getCol(col, row, "route_id")
			if tripID == "" || routeID == "" {
				return nil
			}
			dirID, _ := strconv.Atoi(getCol(col, row, "direction_id"))
			return w.InsertTrip(db.TripRecord{
				Feed:        spec.Feed,
				TripID:      tripID,
				RouteID:     routeID,
				ServiceID:   getCol(col, row, "service_id"),
				DirectionID: dirID,
				Headsign:    getCol(col, row, "trip_headsign"),
				ShapeID:     getCol(col, row, "shape_id"),
			})
		}); err != nil {
			return err
		}

		return importCSV(files, "stop_times.txt", func(col map[string]int, row []string) error {
			tripID := getCol(col, row, "trip_id")
			stopID := getCol(col, row, "stop_id")
			if tripID == "" || stopID == "" {
				return nil
			}
			seq, err := strconv.Atoi(getCol(col, row, "stop_sequence"))
			if err != nil {
				return nil
			}
			arrSec, okArr := parseGTFSTime(getCol(col, row, "arrival_time"))
			depSec, okDep := parseGTFSTime(getCol(col, row, "departure_time"))
			if !okArr && !okDep {
				return nil
			}
			if !okArr {
				arrSec = depSec
			}
			if !okDep {
				depSec = arrSec
			}
			return w.InsertStopTime(db.StopTimeRecord{
				Feed:         spec.Feed,
				TripID:       tripID,
				StopSeq:      seq,
				StopID:       stopID,
				ArrivalSec:   arrSec,
				DepartureSec: depSec,
			})
		})
	})
}

func importOptionalCSV(files map[string]*zip.File, name string, fn func(col map[string]int, row []string) error) error {
	if _, ok := files[strings.ToLower(name)]; !ok {
		return nil
	}
	return importCSV(files, name, fn)
}

func importCSV(files map[string]*zip.File, name string, fn func(col map[string]int, row []string) error) error {
	f, ok := files[strings.ToLower(name)]
	if !ok {
		return fmt.Errorf("missing %s in GTFS zip", name)
	}
	rc, err := f.Open()
	if err != nil {
		return fmt.Errorf("open %s: %w", name, err)
	}
	defer rc.Close()

	cr := csv.NewReader(rc)
	cr.FieldsPerRecord = -1
	cr.LazyQuotes = true

	header, err := cr.Read()
	if err != nil {
		if err == io.EOF {
			return nil
		}
		return fmt.Errorf("read header of %s: %w", name, err)
	}
	col := make(map[string]int, len(header))
	for i, h := range header {
		h = strings.TrimSpace(strings.TrimPrefix(h, "\ufeff"))
		col[h] = i
	}

	for {
		row, err := cr.Read()
		if err == io.EOF {
			break
		}
		if err != nil {
			return fmt.Errorf("read row of %s: %w", name, err)
		}
		if err := fn(col, row); err != nil {
			return fmt.Errorf("import %s: %w", name, err)
		}
	}
	return nil
}

func getCol(col map[string]int, row []string, name string) string {
	idx, ok := col[name]
	if !ok || idx >= len(row) {
		return ""
	}
	return strings.TrimSpace(row[idx])
}

// parseGTFSTime parses "HH:MM:SS" (including hours >= 24) into seconds since service-day midnight.
func parseGTFSTime(s string) (int, bool) {
	if s == "" {
		return 0, false
	}
	parts := strings.Split(s, ":")
	if len(parts) != 3 {
		return 0, false
	}
	h, err1 := strconv.Atoi(parts[0])
	m, err2 := strconv.Atoi(parts[1])
	sec, err3 := strconv.Atoi(parts[2])
	if err1 != nil || err2 != nil || err3 != nil || h < 0 || m < 0 || m >= 60 || sec < 0 || sec >= 60 {
		return 0, false
	}
	return h*3600 + m*60 + sec, true
}

// IsNightLine classifies Kraków night trams (62, 64, 69) and night buses (6xx, 9xx).
func IsNightLine(mode, shortName string) bool {
	s := strings.TrimSpace(shortName)
	if mode == "tram" {
		return s == "62" || s == "64" || s == "69"
	}
	if len(s) == 3 && (s[0] == '6' || s[0] == '9') {
		if _, err := strconv.Atoi(s); err == nil {
			return true
		}
	}
	return false
}
