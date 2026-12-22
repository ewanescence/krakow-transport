package db

import (
	"context"
	"database/sql"
	_ "embed"
	"errors"
	"fmt"
	"math"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode"

	_ "modernc.org/sqlite"
)

//go:embed schema.sql
var schemaSQL string

// SQLiteStore implements Store backed by a pure-Go SQLite database in WAL mode.
type SQLiteStore struct {
	db           *sql.DB
	writeMu      sync.Mutex
	cacheMu      sync.RWMutex
	linesCache   []LineSummary
	networkCache []NetworkLine
}

// OpenSQLite opens (or creates) the SQLite database at path and applies migrations.
func OpenSQLite(path string) (*SQLiteStore, error) {
	dsn := path
	if !strings.Contains(dsn, "?") {
		dsn += "?_pragma=journal_mode(WAL)&_pragma=synchronous(NORMAL)&_pragma=busy_timeout(5000)&_pragma=temp_store(MEMORY)&_pragma=cache_size(-16000)"
	}
	conn, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, fmt.Errorf("db: open sqlite: %w", err)
	}
	// WAL allows concurrent readers while writeMu serializes writers.
	conn.SetMaxOpenConns(8)
	conn.SetMaxIdleConns(4)

	if _, err := conn.Exec(schemaSQL); err != nil {
		_ = conn.Close()
		return nil, fmt.Errorf("db: apply schema: %w", err)
	}
	return &SQLiteStore{db: conn}, nil
}

// Close releases the underlying database handle.
func (s *SQLiteStore) Close() error {
	return s.db.Close()
}

// GetFeedMeta returns stored sync metadata for a feed, or zero FeedMeta if absent.
func (s *SQLiteStore) GetFeedMeta(ctx context.Context, feed string) (FeedMeta, error) {
	var m FeedMeta
	err := s.db.QueryRowContext(ctx,
		`SELECT feed, etag, last_modified, synced_at, route_count, stop_count FROM feed_meta WHERE feed = ?`,
		feed,
	).Scan(&m.Feed, &m.ETag, &m.LastModified, &m.SyncedAt, &m.RouteCount, &m.StopCount)
	if errors.Is(err, sql.ErrNoRows) {
		return FeedMeta{Feed: feed}, nil
	}
	return m, err
}

// ListFeedMeta returns sync metadata for all synced feeds.
func (s *SQLiteStore) ListFeedMeta(ctx context.Context) ([]FeedMeta, error) {
	rows, err := s.db.QueryContext(ctx,
		`SELECT feed, etag, last_modified, synced_at, route_count, stop_count FROM feed_meta ORDER BY feed`,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var out []FeedMeta
	for rows.Next() {
		var m FeedMeta
		if err := rows.Scan(&m.Feed, &m.ETag, &m.LastModified, &m.SyncedAt, &m.RouteCount, &m.StopCount); err != nil {
			return nil, err
		}
		out = append(out, m)
	}
	return out, rows.Err()
}

// ReplaceFeed atomically replaces all static GTFS rows for a single feed inside one transaction.
func (s *SQLiteStore) ReplaceFeed(ctx context.Context, feed string, meta FeedMeta, populate func(w FeedWriter) error) error {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("db: begin tx for feed %s: %w", feed, err)
	}
	defer func() { _ = tx.Rollback() }()

	deleteTables := []string{"stop_times", "trips", "shapes", "calendar_dates", "calendar", "stops", "routes"}
	for _, tbl := range deleteTables {
		if _, err := tx.ExecContext(ctx, "DELETE FROM "+tbl+" WHERE feed = ?", feed); err != nil {
			return fmt.Errorf("db: clear %s for feed %s: %w", tbl, feed, err)
		}
	}

	w, err := newSQLiteFeedWriter(ctx, tx)
	if err != nil {
		return err
	}
	defer w.close()

	if err := populate(w); err != nil {
		return fmt.Errorf("db: populate feed %s: %w", feed, err)
	}

	if meta.Feed == "" {
		meta.Feed = feed
	}
	if meta.RouteCount == 0 {
		meta.RouteCount = w.routeCount
	}
	if meta.StopCount == 0 {
		meta.StopCount = w.stopCount
	}
	if meta.SyncedAt == "" {
		meta.SyncedAt = time.Now().UTC().Format(time.RFC3339)
	}

	_, err = tx.ExecContext(ctx, `
		INSERT INTO feed_meta (feed, etag, last_modified, synced_at, route_count, stop_count)
		VALUES (?, ?, ?, ?, ?, ?)
		ON CONFLICT(feed) DO UPDATE SET
			etag = excluded.etag,
			last_modified = excluded.last_modified,
			synced_at = excluded.synced_at,
			route_count = excluded.route_count,
			stop_count = excluded.stop_count`,
		meta.Feed, meta.ETag, meta.LastModified, meta.SyncedAt, meta.RouteCount, meta.StopCount,
	)
	if err != nil {
		return fmt.Errorf("db: upsert feed_meta for %s: %w", feed, err)
	}

	if err := tx.Commit(); err != nil {
		return fmt.Errorf("db: commit feed %s: %w", feed, err)
	}
	s.cacheMu.Lock()
	s.linesCache = nil
	s.networkCache = nil
	s.cacheMu.Unlock()
	return nil
}

type sqliteFeedWriter struct {
	routeStmt        *sql.Stmt
	stopStmt         *sql.Stmt
	calendarStmt     *sql.Stmt
	calendarDateStmt *sql.Stmt
	shapeStmt        *sql.Stmt
	tripStmt         *sql.Stmt
	stopTimeStmt     *sql.Stmt
	routeCount       int
	stopCount        int
}

func newSQLiteFeedWriter(ctx context.Context, tx *sql.Tx) (*sqliteFeedWriter, error) {
	prep := func(q string) (*sql.Stmt, error) {
		return tx.PrepareContext(ctx, q)
	}
	var w sqliteFeedWriter
	var err error
	if w.routeStmt, err = prep(`INSERT OR REPLACE INTO routes (feed, route_id, short_name, long_name, route_type, mode, is_night, operator, color) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`); err != nil {
		w.close()
		return nil, err
	}
	if w.stopStmt, err = prep(`INSERT OR REPLACE INTO stops (feed, stop_id, code, name, lat, lon) VALUES (?, ?, ?, ?, ?, ?)`); err != nil {
		w.close()
		return nil, err
	}
	if w.calendarStmt, err = prep(`INSERT OR REPLACE INTO calendar (feed, service_id, monday, tuesday, wednesday, thursday, friday, saturday, sunday, start_date, end_date) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`); err != nil {
		w.close()
		return nil, err
	}
	if w.calendarDateStmt, err = prep(`INSERT OR REPLACE INTO calendar_dates (feed, service_id, date, exception_type) VALUES (?, ?, ?, ?)`); err != nil {
		w.close()
		return nil, err
	}
	if w.shapeStmt, err = prep(`INSERT OR REPLACE INTO shapes (feed, shape_id, seq, lat, lon) VALUES (?, ?, ?, ?, ?)`); err != nil {
		w.close()
		return nil, err
	}
	if w.tripStmt, err = prep(`INSERT OR REPLACE INTO trips (feed, trip_id, route_id, service_id, direction_id, headsign, shape_id) VALUES (?, ?, ?, ?, ?, ?, ?)`); err != nil {
		w.close()
		return nil, err
	}
	if w.stopTimeStmt, err = prep(`INSERT OR REPLACE INTO stop_times (feed, trip_id, stop_seq, stop_id, arrival_sec, departure_sec) VALUES (?, ?, ?, ?, ?, ?)`); err != nil {
		w.close()
		return nil, err
	}
	return &w, nil
}

func (w *sqliteFeedWriter) close() {
	for _, st := range []*sql.Stmt{w.routeStmt, w.stopStmt, w.calendarStmt, w.calendarDateStmt, w.shapeStmt, w.tripStmt, w.stopTimeStmt} {
		if st != nil {
			_ = st.Close()
		}
	}
}

func (w *sqliteFeedWriter) InsertRoute(r RouteRecord) error {
	night := 0
	if r.IsNight {
		night = 1
	}
	if _, err := w.routeStmt.Exec(r.Feed, r.RouteID, r.ShortName, r.LongName, r.RouteType, r.Mode, night, r.Operator, r.Color); err != nil {
		return err
	}
	w.routeCount++
	return nil
}

func (w *sqliteFeedWriter) InsertStop(s StopRecord) error {
	if _, err := w.stopStmt.Exec(s.Feed, s.StopID, s.Code, s.Name, s.Lat, s.Lon); err != nil {
		return err
	}
	w.stopCount++
	return nil
}

func (w *sqliteFeedWriter) InsertCalendar(c CalendarRecord) error {
	_, err := w.calendarStmt.Exec(c.Feed, c.ServiceID, c.Monday, c.Tuesday, c.Wednesday, c.Thursday, c.Friday, c.Saturday, c.Sunday, c.StartDate, c.EndDate)
	return err
}

func (w *sqliteFeedWriter) InsertCalendarDate(cd CalendarDateRecord) error {
	_, err := w.calendarDateStmt.Exec(cd.Feed, cd.ServiceID, cd.Date, cd.ExceptionType)
	return err
}

func (w *sqliteFeedWriter) InsertShape(sh ShapeRecord) error {
	_, err := w.shapeStmt.Exec(sh.Feed, sh.ShapeID, sh.Seq, sh.Lat, sh.Lon)
	return err
}

func (w *sqliteFeedWriter) InsertTrip(tr TripRecord) error {
	_, err := w.tripStmt.Exec(tr.Feed, tr.TripID, tr.RouteID, tr.ServiceID, tr.DirectionID, tr.Headsign, tr.ShapeID)
	return err
}

func (w *sqliteFeedWriter) InsertStopTime(st StopTimeRecord) error {
	_, err := w.stopTimeStmt.Exec(st.Feed, st.TripID, st.StopSeq, st.StopID, st.ArrivalSec, st.DepartureSec)
	return err
}

// ListLines returns all routes sorted naturally with primary direction endpoints and stop names.
func (s *SQLiteStore) ListLines(ctx context.Context) ([]LineSummary, error) {
	s.cacheMu.RLock()
	if s.linesCache != nil {
		out := make([]LineSummary, len(s.linesCache))
		copy(out, s.linesCache)
		s.cacheMu.RUnlock()
		return out, nil
	}
	s.cacheMu.RUnlock()

	rows, err := s.db.QueryContext(ctx, `
		SELECT feed, route_id, short_name, long_name, mode, is_night, operator, color
		FROM routes
	`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var lines []LineSummary
	idx := make(map[string]int)
	for rows.Next() {
		var l LineSummary
		var night int
		if err := rows.Scan(&l.Feed, &l.RouteID, &l.ShortName, &l.LongName, &l.Mode, &night, &l.Operator, &l.Color); err != nil {
			return nil, err
		}
		l.IsNight = night != 0
		l.Endpoints = []string{}
		idx[LookupKey(l.Feed, l.RouteID)] = len(lines)
		lines = append(lines, l)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}

	// Derive the most frequent headsign per (feed, route_id, direction_id).
	hRows, err := s.db.QueryContext(ctx, `
		SELECT feed, route_id, direction_id, headsign, COUNT(*) AS cnt
		FROM trips
		WHERE headsign != ''
		GROUP BY feed, route_id, direction_id, headsign
		ORDER BY feed, route_id, direction_id, cnt DESC
	`)
	if err != nil {
		return nil, err
	}
	defer hRows.Close()

	seenDir := make(map[string]bool)
	for hRows.Next() {
		var feed, routeID, headsign string
		var dirID, cnt int
		if err := hRows.Scan(&feed, &routeID, &dirID, &headsign, &cnt); err != nil {
			return nil, err
		}
		dirKey := fmt.Sprintf("%s\x00%s\x00%d", feed, routeID, dirID)
		if seenDir[dirKey] {
			continue
		}
		seenDir[dirKey] = true
		if i, ok := idx[LookupKey(feed, routeID)]; ok {
			dup := false
			for _, ep := range lines[i].Endpoints {
				if ep == headsign {
					dup = true
					break
				}
			}
			if !dup && len(lines[i].Endpoints) < 2 {
				lines[i].Endpoints = append(lines[i].Endpoints, headsign)
			}
		}
	}
	if err := hRows.Err(); err != nil {
		return nil, err
	}

	// Populate distinct stop names per line using one representative trip per route variant.
	sRows, err := s.db.QueryContext(ctx, `
		WITH rep AS (
			SELECT feed, route_id, MIN(trip_id) AS trip_id
			FROM trips
			GROUP BY feed, route_id, direction_id, shape_id, headsign
		)
		SELECT DISTINCT rep.feed, rep.route_id, s.name
		FROM rep
		JOIN stop_times st ON st.feed = rep.feed AND st.trip_id = rep.trip_id
		JOIN stops s ON s.feed = st.feed AND s.stop_id = st.stop_id
		ORDER BY rep.feed, rep.route_id, s.name
	`)
	if err != nil {
		return nil, err
	}
	defer sRows.Close()

	for sRows.Next() {
		var feed, routeID, stopName string
		if err := sRows.Scan(&feed, &routeID, &stopName); err != nil {
			return nil, err
		}
		if i, ok := idx[LookupKey(feed, routeID)]; ok && stopName != "" {
			lines[i].StopNames = append(lines[i].StopNames, stopName)
		}
	}
	if err := sRows.Err(); err != nil {
		return nil, err
	}

	sort.Slice(lines, func(i, j int) bool {
		if lines[i].Mode != lines[j].Mode {
			return lines[i].Mode == "tram"
		}
		if c := compareNatural(lines[i].ShortName, lines[j].ShortName); c != 0 {
			return c < 0
		}
		return lines[i].Feed < lines[j].Feed
	})

	if len(lines) > 0 {
		s.cacheMu.Lock()
		s.linesCache = lines
		s.cacheMu.Unlock()
		out := make([]LineSummary, len(lines))
		copy(out, lines)
		return out, nil
	}
	return lines, nil
}

// GetNetworkMap returns one simplified route polyline per line for the citywide transit network map.
func (s *SQLiteStore) GetNetworkMap(ctx context.Context) ([]NetworkLine, error) {
	s.cacheMu.RLock()
	if s.networkCache != nil {
		out := make([]NetworkLine, len(s.networkCache))
		copy(out, s.networkCache)
		s.cacheMu.RUnlock()
		return out, nil
	}
	s.cacheMu.RUnlock()

	rRows, err := s.db.QueryContext(ctx, `
		SELECT feed, route_id, short_name, mode
		FROM routes
	`)
	if err != nil {
		return nil, err
	}
	defer rRows.Close()

	var lines []NetworkLine
	idx := make(map[string]int)
	for rRows.Next() {
		var l NetworkLine
		if err := rRows.Scan(&l.Feed, &l.RouteID, &l.ShortName, &l.Mode); err != nil {
			return nil, err
		}
		l.Endpoints = []string{}
		idx[LookupKey(l.Feed, l.RouteID)] = len(lines)
		lines = append(lines, l)
	}
	if err := rRows.Err(); err != nil {
		return nil, err
	}

	// Primary endpoints per direction.
	hRows, err := s.db.QueryContext(ctx, `
		SELECT feed, route_id, direction_id, headsign, COUNT(*) AS cnt
		FROM trips
		WHERE headsign != ''
		GROUP BY feed, route_id, direction_id, headsign
		ORDER BY feed, route_id, direction_id, cnt DESC
	`)
	if err != nil {
		return nil, err
	}
	defer hRows.Close()

	seenDir := make(map[string]bool)
	for hRows.Next() {
		var feed, routeID, headsign string
		var dirID, cnt int
		if err := hRows.Scan(&feed, &routeID, &dirID, &headsign, &cnt); err != nil {
			return nil, err
		}
		dirKey := fmt.Sprintf("%s\x00%s\x00%d", feed, routeID, dirID)
		if seenDir[dirKey] {
			continue
		}
		seenDir[dirKey] = true
		if i, ok := idx[LookupKey(feed, routeID)]; ok {
			dup := false
			for _, ep := range lines[i].Endpoints {
				if ep == headsign {
					dup = true
					break
				}
			}
			if !dup && len(lines[i].Endpoints) < 2 {
				lines[i].Endpoints = append(lines[i].Endpoints, headsign)
			}
		}
	}
	if err := hRows.Err(); err != nil {
		return nil, err
	}

	// Pick the most frequent non-empty shape_id per (feed, route_id).
	shChoiceRows, err := s.db.QueryContext(ctx, `
		SELECT feed, route_id, shape_id, COUNT(*) AS cnt
		FROM trips
		WHERE shape_id != ''
		GROUP BY feed, route_id, shape_id
		ORDER BY feed, route_id, cnt DESC
	`)
	if err != nil {
		return nil, err
	}
	defer shChoiceRows.Close()

	routeShape := make(map[string]string)
	wantedShapes := make(map[string]bool)
	for shChoiceRows.Next() {
		var feed, routeID, shapeID string
		var cnt int
		if err := shChoiceRows.Scan(&feed, &routeID, &shapeID, &cnt); err != nil {
			return nil, err
		}
		rKey := LookupKey(feed, routeID)
		if _, exists := routeShape[rKey]; exists {
			continue
		}
		routeShape[rKey] = shapeID
		wantedShapes[LookupKey(feed, shapeID)] = true
	}
	if err := shChoiceRows.Err(); err != nil {
		return nil, err
	}

	// Load coordinates for all selected shapes in one sequential scan.
	shapeCoords := make(map[string][][2]float64, len(wantedShapes))
	if len(wantedShapes) > 0 {
		pRows, err := s.db.QueryContext(ctx, `
			SELECT feed, shape_id, lat, lon
			FROM shapes
			ORDER BY feed, shape_id, seq ASC
		`)
		if err != nil {
			return nil, err
		}
		defer pRows.Close()

		for pRows.Next() {
			var feed, shapeID string
			var lat, lon float64
			if err := pRows.Scan(&feed, &shapeID, &lat, &lon); err != nil {
				return nil, err
			}
			k := LookupKey(feed, shapeID)
			if wantedShapes[k] {
				shapeCoords[k] = append(shapeCoords[k], [2]float64{lon, lat})
			}
		}
		if err := pRows.Err(); err != nil {
			return nil, err
		}
	}

	out := make([]NetworkLine, 0, len(lines))
	for _, l := range lines {
		rKey := LookupKey(l.Feed, l.RouteID)
		var coords [][2]float64
		if shID, ok := routeShape[rKey]; ok {
			coords = shapeCoords[LookupKey(l.Feed, shID)]
		}
		if len(coords) < 2 {
			var tripID string
			err := s.db.QueryRowContext(ctx, `
				SELECT trip_id FROM trips WHERE feed = ? AND route_id = ? LIMIT 1
			`, l.Feed, l.RouteID).Scan(&tripID)
			if err == nil && tripID != "" {
				stops, err := s.loadTripStops(ctx, l.Feed, tripID)
				if err == nil && len(stops) >= 2 {
					coords = make([][2]float64, 0, len(stops))
					for _, st := range stops {
						coords = append(coords, [2]float64{st.Lon, st.Lat})
					}
				}
			}
		}
		if len(coords) < 2 {
			continue
		}
		l.Coordinates = roundPolyline(simplifyPolyline(coords, 0.00010))
		if len(l.Coordinates) >= 2 {
			out = append(out, l)
		}
	}

	sort.Slice(out, func(i, j int) bool {
		if out[i].Mode != out[j].Mode {
			return out[i].Mode == "tram"
		}
		if c := compareNatural(out[i].ShortName, out[j].ShortName); c != 0 {
			return c < 0
		}
		return out[i].Feed < out[j].Feed
	})

	if len(out) > 0 {
		s.cacheMu.Lock()
		s.networkCache = out
		s.cacheMu.Unlock()
	}
	return out, nil
}

// GetLineDetail returns metadata, directions with ordered stops, and route shapes for a line.
func (s *SQLiteStore) GetLineDetail(ctx context.Context, feed, routeID string, now time.Time) (LineDetail, error) {
	var detail LineDetail
	var night int
	err := s.db.QueryRowContext(ctx, `
		SELECT feed, route_id, short_name, long_name, mode, is_night, operator, color
		FROM routes
		WHERE feed = ? AND route_id = ?`,
		feed, routeID,
	).Scan(&detail.Line.Feed, &detail.Line.RouteID, &detail.Line.ShortName, &detail.Line.LongName, &detail.Line.Mode, &night, &detail.Line.Operator, &detail.Line.Color)
	if errors.Is(err, sql.ErrNoRows) {
		return detail, ErrNotFound
	}
	if err != nil {
		return detail, err
	}
	detail.Line.IsNight = night != 0
	detail.Line.Endpoints = []string{}
	detail.Directions = []DirectionInfo{}
	detail.Shapes = []ShapeLine{}

	activeServices, _ := s.activeServicesForDate(ctx, feed, now)

	// Pick one representative trip per direction_id (preferring active services and most stops).
	tRows, err := s.db.QueryContext(ctx, `
		SELECT t.trip_id, t.direction_id, t.headsign, t.shape_id, t.service_id,
		       (SELECT COUNT(*) FROM stop_times st WHERE st.feed = t.feed AND st.trip_id = t.trip_id) AS stop_cnt
		FROM trips t
		WHERE t.feed = ? AND t.route_id = ?
	`, feed, routeID)
	if err != nil {
		return detail, err
	}
	defer tRows.Close()

	type candidate struct {
		tripID   string
		dirID    int
		headsign string
		shapeID  string
		active   bool
		stopCnt  int
	}
	bestByDir := make(map[int]candidate)
	dirSet := make(map[int]bool)

	for tRows.Next() {
		var c candidate
		var svcID string
		if err := tRows.Scan(&c.tripID, &c.dirID, &c.headsign, &c.shapeID, &svcID, &c.stopCnt); err != nil {
			return detail, err
		}
		c.active = activeServices[svcID]
		dirSet[c.dirID] = true
		prev, exists := bestByDir[c.dirID]
		if !exists || (c.active && !prev.active) || (c.active == prev.active && c.stopCnt > prev.stopCnt) {
			bestByDir[c.dirID] = c
		}
	}
	if err := tRows.Err(); err != nil {
		return detail, err
	}

	dirIDs := make([]int, 0, len(dirSet))
	for d := range dirSet {
		dirIDs = append(dirIDs, d)
	}
	sort.Ints(dirIDs)

	for _, dirID := range dirIDs {
		cand := bestByDir[dirID]
		stops, err := s.loadTripStops(ctx, feed, cand.tripID)
		if err != nil {
			return detail, err
		}
		headsign := cand.headsign
		if headsign == "" && len(stops) > 0 {
			headsign = stops[len(stops)-1].Name
		}
		if headsign != "" {
			detail.Line.Endpoints = append(detail.Line.Endpoints, headsign)
		}
		detail.Directions = append(detail.Directions, DirectionInfo{
			ID:       dirID,
			Headsign: headsign,
			Stops:    stops,
			ShapeID:  cand.shapeID,
		})

		coords, err := s.loadShapeCoords(ctx, feed, cand.shapeID)
		if err != nil {
			return detail, err
		}
		if len(coords) < 2 && len(stops) >= 2 {
			coords = make([][2]float64, 0, len(stops))
			for _, st := range stops {
				coords = append(coords, [2]float64{st.Lon, st.Lat})
			}
		}
		if len(coords) >= 2 {
			detail.Shapes = append(detail.Shapes, ShapeLine{
				DirectionID: dirID,
				ShapeID:     cand.shapeID,
				Coordinates: coords,
			})
		}
	}
	return detail, nil
}

func (s *SQLiteStore) loadTripStops(ctx context.Context, feed, tripID string) ([]LineStop, error) {
	rows, err := s.db.QueryContext(ctx, `
		SELECT st.stop_id, s.code, s.name, s.lat, s.lon, st.stop_seq
		FROM stop_times st
		JOIN stops s ON s.feed = st.feed AND s.stop_id = st.stop_id
		WHERE st.feed = ? AND st.trip_id = ?
		ORDER BY st.stop_seq ASC
	`, feed, tripID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	stops := []LineStop{}
	for rows.Next() {
		var ls LineStop
		if err := rows.Scan(&ls.StopID, &ls.Code, &ls.Name, &ls.Lat, &ls.Lon, &ls.Seq); err != nil {
			return nil, err
		}
		stops = append(stops, ls)
	}
	return stops, rows.Err()
}

func (s *SQLiteStore) loadShapeCoords(ctx context.Context, feed, shapeID string) ([][2]float64, error) {
	if shapeID == "" {
		return nil, nil
	}
	rows, err := s.db.QueryContext(ctx, `
		SELECT lat, lon FROM shapes WHERE feed = ? AND shape_id = ? ORDER BY seq ASC
	`, feed, shapeID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var coords [][2]float64
	for rows.Next() {
		var lat, lon float64
		if err := rows.Scan(&lat, &lon); err != nil {
			return nil, err
		}
		coords = append(coords, [2]float64{lon, lat})
	}
	return coords, rows.Err()
}

// GetStopSchedule returns upcoming departures and a grouped hour->minute timetable for a stop on a line.
func (s *SQLiteStore) GetStopSchedule(ctx context.Context, feed, routeID string, directionID int, stopID, dayType string, now time.Time) (StopSchedule, error) {
	if dayType == "" {
		dayType = "today"
	}
	out := StopSchedule{
		Feed:        feed,
		RouteID:     routeID,
		DirectionID: directionID,
		StopID:      stopID,
		DayType:     dayType,
		Upcoming:    []Departure{},
		Timetable:   []HourRow{},
	}

	if err := s.db.QueryRowContext(ctx, `SELECT name FROM stops WHERE feed = ? AND stop_id = ?`, feed, stopID).Scan(&out.StopName); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return out, ErrNotFound
		}
		return out, err
	}

	targetDate, err := s.resolveServiceDate(ctx, feed, routeID, directionID, dayType, now)
	if err != nil {
		return out, err
	}
	out.ServiceDate = targetDate.Format("2006-01-02")

	// Build timetable for targetDate.
	targetSvcs, err := s.activeServicesForDate(ctx, feed, targetDate)
	if err != nil {
		return out, err
	}
	dayDeps, err := s.queryDepartures(ctx, feed, routeID, directionID, stopID, targetSvcs)
	if err != nil {
		return out, err
	}

	out.Timetable = buildTimetable(dayDeps)

	// Build upcoming departures relative to now (including yesterday's post-midnight trips).
	nowSec := now.Hour()*3600 + now.Minute()*60 + now.Second()
	if dayType == "today" {
		yestDate := now.AddDate(0, 0, -1)
		yestSvcs, _ := s.activeServicesForDate(ctx, feed, yestDate)
		var upcoming []Departure
		if len(yestSvcs) > 0 {
			yestDeps, err := s.queryDepartures(ctx, feed, routeID, directionID, stopID, yestSvcs)
			if err == nil {
				for _, d := range yestDeps {
					if d.ScheduledSec >= 86400 && d.ScheduledSec-86400 >= nowSec-600 {
						relSec := d.ScheduledSec - 86400
						d.ScheduledSec = relSec
						d.ScheduledTime = formatClock(relSec)
						d.MinutesUntil = roundMinutesUntil(relSec - nowSec)
						upcoming = append(upcoming, d)
					}
				}
			}
		}
		for _, d := range dayDeps {
			if d.ScheduledSec >= nowSec-600 {
				d.MinutesUntil = roundMinutesUntil(d.ScheduledSec - nowSec)
				upcoming = append(upcoming, d)
			}
		}
		sort.Slice(upcoming, func(i, j int) bool {
			return upcoming[i].ScheduledSec < upcoming[j].ScheduledSec
		})
		if len(upcoming) > 24 {
			upcoming = upcoming[:24]
		}
		if upcoming != nil {
			out.Upcoming = upcoming
		}
	}
	return out, nil
}

func (s *SQLiteStore) resolveServiceDate(ctx context.Context, feed, routeID string, directionID int, dayType string, now time.Time) (time.Time, error) {
	base := time.Date(now.Year(), now.Month(), now.Day(), 12, 0, 0, 0, now.Location())
	if dayType == "today" {
		return base, nil
	}
	matches := func(wd time.Weekday) bool {
		switch dayType {
		case "weekday":
			return wd >= time.Monday && wd <= time.Friday
		case "saturday":
			return wd == time.Saturday
		case "sunday":
			return wd == time.Sunday
		default:
			return true
		}
	}
	var firstMatch time.Time
	for offset := 0; offset <= 14; offset++ {
		d := base.AddDate(0, 0, offset)
		if !matches(d.Weekday()) {
			continue
		}
		if firstMatch.IsZero() {
			firstMatch = d
		}
		svcs, err := s.activeServicesForDate(ctx, feed, d)
		if err != nil || len(svcs) == 0 {
			continue
		}
		has, err := s.hasActiveTrip(ctx, feed, routeID, directionID, svcs)
		if err == nil && has {
			return d, nil
		}
	}
	if !firstMatch.IsZero() {
		return firstMatch, nil
	}
	return base, nil
}

func (s *SQLiteStore) hasActiveTrip(ctx context.Context, feed, routeID string, directionID int, svcs map[string]bool) (bool, error) {
	rows, err := s.db.QueryContext(ctx, `
		SELECT DISTINCT service_id FROM trips WHERE feed = ? AND route_id = ? AND direction_id = ?
	`, feed, routeID, directionID)
	if err != nil {
		return false, err
	}
	defer rows.Close()
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return false, err
		}
		if svcs[id] {
			return true, nil
		}
	}
	return false, rows.Err()
}

func (s *SQLiteStore) activeServicesForDate(ctx context.Context, feed string, date time.Time) (map[string]bool, error) {
	dateStr := date.Format("20060102")
	active := make(map[string]bool)

	col := weekdayColumn(date.Weekday())
	q := fmt.Sprintf(`
		SELECT service_id FROM calendar
		WHERE feed = ? AND start_date <= ? AND end_date >= ? AND %s = 1
	`, col)
	rows, err := s.db.QueryContext(ctx, q, feed, dateStr, dateStr)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			_ = rows.Close()
			return nil, err
		}
		active[id] = true
	}
	_ = rows.Close()

	eRows, err := s.db.QueryContext(ctx, `
		SELECT service_id, exception_type FROM calendar_dates WHERE feed = ? AND date = ?
	`, feed, dateStr)
	if err != nil {
		return nil, err
	}
	defer eRows.Close()
	for eRows.Next() {
		var id string
		var excType int
		if err := eRows.Scan(&id, &excType); err != nil {
			return nil, err
		}
		if excType == 1 {
			active[id] = true
		} else if excType == 2 {
			delete(active, id)
		}
	}
	return active, eRows.Err()
}

func (s *SQLiteStore) queryDepartures(ctx context.Context, feed, routeID string, directionID int, stopID string, svcs map[string]bool) ([]Departure, error) {
	if len(svcs) == 0 {
		return nil, nil
	}
	rows, err := s.db.QueryContext(ctx, `
		SELECT t.trip_id, t.service_id, st.stop_seq, st.stop_id, t.headsign, st.departure_sec
		FROM stop_times st
		JOIN trips t ON t.feed = st.feed AND t.trip_id = st.trip_id
		WHERE st.feed = ? AND t.route_id = ? AND t.direction_id = ? AND st.stop_id = ?
		ORDER BY st.departure_sec ASC
	`, feed, routeID, directionID, stopID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var deps []Departure
	for rows.Next() {
		var d Departure
		var svcID string
		if err := rows.Scan(&d.TripID, &svcID, &d.StopSeq, &d.StopID, &d.Headsign, &d.ScheduledSec); err != nil {
			return nil, err
		}
		if !svcs[svcID] {
			continue
		}
		d.ScheduledTime = formatClock(d.ScheduledSec)
		deps = append(deps, d)
	}
	return deps, rows.Err()
}

func buildTimetable(deps []Departure) []HourRow {
	if len(deps) == 0 {
		return []HourRow{}
	}
	byHour := make(map[int][]MinuteItem)
	seen := make(map[string]bool)
	for _, d := range deps {
		hour := (d.ScheduledSec / 3600) % 24
		min := (d.ScheduledSec % 3600) / 60
		key := fmt.Sprintf("%02d:%02d\x00%s", hour, min, d.Headsign)
		if seen[key] {
			continue
		}
		seen[key] = true
		byHour[hour] = append(byHour[hour], MinuteItem{
			Minute:   fmt.Sprintf("%02d", min),
			Headsign: d.Headsign,
		})
	}

	// Transit day ordering: 04..23, then 00..03.
	hours := make([]int, 0, len(byHour))
	for h := range byHour {
		hours = append(hours, h)
	}
	sort.Slice(hours, func(i, j int) bool {
		hi, hj := hours[i], hours[j]
		if hi < 4 {
			hi += 24
		}
		if hj < 4 {
			hj += 24
		}
		return hi < hj
	})

	rows := make([]HourRow, 0, len(hours))
	for _, h := range hours {
		items := byHour[h]
		sort.Slice(items, func(i, j int) bool {
			return items[i].Minute < items[j].Minute
		})
		rows = append(rows, HourRow{Hour: h, Entries: items})
	}
	return rows
}

// BuildRealtimeLookup loads compact route, trip, and stop lookup tables into memory.
func (s *SQLiteStore) BuildRealtimeLookup(ctx context.Context) (*RealtimeLookup, error) {
	lookup := &RealtimeLookup{
		Trips:  make(map[string]TripMeta),
		Routes: make(map[string]RouteMeta),
		Stops:  make(map[string]StopMeta),
	}

	rRows, err := s.db.QueryContext(ctx, `
		SELECT feed, route_id, short_name, mode, is_night, operator, color FROM routes
	`)
	if err != nil {
		return nil, err
	}
	for rRows.Next() {
		var rm RouteMeta
		var night int
		if err := rRows.Scan(&rm.Feed, &rm.RouteID, &rm.ShortName, &rm.Mode, &night, &rm.Operator, &rm.Color); err != nil {
			_ = rRows.Close()
			return nil, err
		}
		rm.IsNight = night != 0
		lookup.Routes[LookupKey(rm.Feed, rm.RouteID)] = rm
	}
	_ = rRows.Close()

	tRows, err := s.db.QueryContext(ctx, `
		SELECT feed, trip_id, route_id, direction_id, headsign FROM trips
	`)
	if err != nil {
		return nil, err
	}
	for tRows.Next() {
		var feed, tripID, routeID, headsign string
		var dirID int
		if err := tRows.Scan(&feed, &tripID, &routeID, &dirID, &headsign); err != nil {
			_ = tRows.Close()
			return nil, err
		}
		rm := lookup.Routes[LookupKey(feed, routeID)]
		lookup.Trips[LookupKey(feed, tripID)] = TripMeta{
			Feed:        feed,
			RouteID:     routeID,
			ShortName:   rm.ShortName,
			Headsign:    headsign,
			DirectionID: dirID,
			Mode:        rm.Mode,
			IsNight:     rm.IsNight,
			Operator:    rm.Operator,
			Color:       rm.Color,
		}
	}
	_ = tRows.Close()

	sRows, err := s.db.QueryContext(ctx, `
		SELECT feed, stop_id, name, lat, lon FROM stops
	`)
	if err != nil {
		return nil, err
	}
	defer sRows.Close()
	for sRows.Next() {
		var feed, stopID string
		var sm StopMeta
		if err := sRows.Scan(&feed, &stopID, &sm.Name, &sm.Lat, &sm.Lon); err != nil {
			return nil, err
		}
		lookup.Stops[LookupKey(feed, stopID)] = sm
	}
	return lookup, sRows.Err()
}

func weekdayColumn(wd time.Weekday) string {
	switch wd {
	case time.Monday:
		return "monday"
	case time.Tuesday:
		return "tuesday"
	case time.Wednesday:
		return "wednesday"
	case time.Thursday:
		return "thursday"
	case time.Friday:
		return "friday"
	case time.Saturday:
		return "saturday"
	default:
		return "sunday"
	}
}

func formatClock(sec int) string {
	h := (sec / 3600) % 24
	m := (sec % 3600) / 60
	return fmt.Sprintf("%02d:%02d", h, m)
}

func roundMinutesUntil(diffSec int) int {
	if diffSec <= 0 {
		return 0
	}
	return (diffSec + 30) / 60
}

// compareNatural orders "1", "2", "10", "50", "100", "LR0" naturally.
func compareNatural(a, b string) int {
	na, ra := splitLeadingInt(a)
	nb, rb := splitLeadingInt(b)
	switch {
	case na >= 0 && nb >= 0:
		if na != nb {
			if na < nb {
				return -1
			}
			return 1
		}
		return strings.Compare(ra, rb)
	case na >= 0:
		return -1
	case nb >= 0:
		return 1
	default:
		return strings.Compare(a, b)
	}
}

func splitLeadingInt(s string) (int, string) {
	i := 0
	for i < len(s) && unicode.IsDigit(rune(s[i])) {
		i++
	}
	if i == 0 {
		return -1, s
	}
	v, err := strconv.Atoi(s[:i])
	if err != nil {
		return -1, s
	}
	return v, s[i:]
}

// simplifyPolyline reduces vertex count using iterative Douglas-Peucker while preserving endpoints.
func simplifyPolyline(pts [][2]float64, epsilon float64) [][2]float64 {
	if len(pts) <= 2 || epsilon <= 0 {
		return pts
	}
	keep := make([]bool, len(pts))
	keep[0] = true
	keep[len(pts)-1] = true

	type span struct{ start, end int }
	stack := []span{{0, len(pts) - 1}}
	for len(stack) > 0 {
		cur := stack[len(stack)-1]
		stack = stack[:len(stack)-1]
		if cur.end <= cur.start+1 {
			continue
		}
		maxDist := -1.0
		maxIdx := -1
		a, b := pts[cur.start], pts[cur.end]
		for i := cur.start + 1; i < cur.end; i++ {
			if d := perpDistance(pts[i], a, b); d > maxDist {
				maxDist = d
				maxIdx = i
			}
		}
		if maxDist > epsilon && maxIdx >= 0 {
			keep[maxIdx] = true
			stack = append(stack, span{cur.start, maxIdx}, span{maxIdx, cur.end})
		}
	}

	out := make([][2]float64, 0, len(pts))
	for i, p := range pts {
		if keep[i] {
			out = append(out, p)
		}
	}
	return out
}

func perpDistance(p, a, b [2]float64) float64 {
	dx := b[0] - a[0]
	dy := b[1] - a[1]
	if dx == 0 && dy == 0 {
		return math.Hypot(p[0]-a[0], p[1]-a[1])
	}
	t := ((p[0]-a[0])*dx + (p[1]-a[1])*dy) / (dx*dx + dy*dy)
	if t < 0 {
		t = 0
	} else if t > 1 {
		t = 1
	}
	return math.Hypot(p[0]-(a[0]+t*dx), p[1]-(a[1]+t*dy))
}

func roundPolyline(pts [][2]float64) [][2]float64 {
	out := make([][2]float64, len(pts))
	for i, p := range pts {
		out[i] = [2]float64{
			math.Round(p[0]*1e5) / 1e5,
			math.Round(p[1]*1e5) / 1e5,
		}
	}
	return out
}
