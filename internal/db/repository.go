package db

import (
	"context"
	"errors"
	"time"
)

// ErrNotFound is returned when a requested line or entity does not exist.
var ErrNotFound = errors.New("db: not found")

// Store defines the persistence contract for static GTFS data so SQLite can
// be replaced by another backend (e.g. PostgreSQL) without changing callers.
type Store interface {
	Close() error
	GetFeedMeta(ctx context.Context, feed string) (FeedMeta, error)
	ListFeedMeta(ctx context.Context) ([]FeedMeta, error)
	ReplaceFeed(ctx context.Context, feed string, meta FeedMeta, populate func(w FeedWriter) error) error
	ListLines(ctx context.Context) ([]LineSummary, error)
	GetNetworkMap(ctx context.Context) ([]NetworkLine, error)
	GetLineDetail(ctx context.Context, feed, routeID string, now time.Time) (LineDetail, error)
	GetStopSchedule(ctx context.Context, feed, routeID string, directionID int, stopID, dayType string, now time.Time) (StopSchedule, error)
	BuildRealtimeLookup(ctx context.Context) (*RealtimeLookup, error)
}

// FeedWriter inserts rows inside a single atomic ReplaceFeed transaction.
type FeedWriter interface {
	InsertRoute(r RouteRecord) error
	InsertStop(s StopRecord) error
	InsertCalendar(c CalendarRecord) error
	InsertCalendarDate(cd CalendarDateRecord) error
	InsertShape(sh ShapeRecord) error
	InsertTrip(tr TripRecord) error
	InsertStopTime(st StopTimeRecord) error
}

// FeedMeta stores sync metadata for a ZTP static GTFS feed ("T", "A", or "M").
type FeedMeta struct {
	Feed         string `json:"feed"`
	ETag         string `json:"etag,omitempty"`
	LastModified string `json:"lastModified,omitempty"`
	SyncedAt     string `json:"syncedAt,omitempty"`
	RouteCount   int    `json:"routeCount"`
	StopCount    int    `json:"stopCount"`
}

// RouteRecord maps to a row in routes.
type RouteRecord struct {
	Feed      string
	RouteID   string
	ShortName string
	LongName  string
	RouteType int
	Mode      string // "tram" or "bus"
	IsNight   bool
	Operator  string
	Color     string
}

// StopRecord maps to a row in stops.
type StopRecord struct {
	Feed   string
	StopID string
	Code   string
	Name   string
	Lat    float64
	Lon    float64
}

// CalendarRecord maps to a row in calendar.
type CalendarRecord struct {
	Feed      string
	ServiceID string
	Monday    int
	Tuesday   int
	Wednesday int
	Thursday  int
	Friday    int
	Saturday  int
	Sunday    int
	StartDate string
	EndDate   string
}

// CalendarDateRecord maps to a row in calendar_dates.
type CalendarDateRecord struct {
	Feed          string
	ServiceID     string
	Date          string
	ExceptionType int
}

// ShapeRecord maps to a row in shapes.
type ShapeRecord struct {
	Feed    string
	ShapeID string
	Seq     int
	Lat     float64
	Lon     float64
}

// TripRecord maps to a row in trips.
type TripRecord struct {
	Feed        string
	TripID      string
	RouteID     string
	ServiceID   string
	DirectionID int
	Headsign    string
	ShapeID     string
}

// StopTimeRecord maps to a row in stop_times.
type StopTimeRecord struct {
	Feed         string
	TripID       string
	StopSeq      int
	StopID       string
	ArrivalSec   int
	DepartureSec int
}

// LineSummary represents a public transit line in the sidebar list.
type LineSummary struct {
	Feed           string   `json:"feed"`
	RouteID        string   `json:"routeId"`
	ShortName      string   `json:"shortName"`
	LongName       string   `json:"longName,omitempty"`
	Mode           string   `json:"mode"`
	IsNight        bool     `json:"isNight"`
	Operator       string   `json:"operator"`
	Color          string   `json:"color,omitempty"`
	Endpoints      []string `json:"endpoints"`
	StopNames      []string `json:"stopNames,omitempty"`
	ActiveVehicles int      `json:"activeVehicles"`
	HasAlerts      bool     `json:"hasAlerts"`
}

// NetworkLine is a simplified route polyline for the citywide transit network map.
type NetworkLine struct {
	Feed        string       `json:"feed"`
	RouteID     string       `json:"routeId"`
	ShortName   string       `json:"shortName"`
	Mode        string       `json:"mode"`
	Endpoints   []string     `json:"endpoints"`
	Coordinates [][2]float64 `json:"coordinates"`
}

// LineDetail provides full static route geometry, directions, and stops for one line.
type LineDetail struct {
	Line       LineSummary     `json:"line"`
	Directions []DirectionInfo `json:"directions"`
	Shapes     []ShapeLine     `json:"shapes"`
}

// DirectionInfo represents a travel direction with its ordered stop list.
type DirectionInfo struct {
	ID       int        `json:"id"`
	Headsign string     `json:"headsign"`
	Stops    []LineStop `json:"stops"`
	ShapeID  string     `json:"shapeId,omitempty"`
}

// LineStop represents an ordered stop along a direction.
type LineStop struct {
	StopID string  `json:"stopId"`
	Code   string  `json:"code,omitempty"`
	Name   string  `json:"name"`
	Lat    float64 `json:"lat"`
	Lon    float64 `json:"lon"`
	Seq    int     `json:"seq"`
}

// ShapeLine is a polyline coordinate sequence for a direction in [lon, lat] GeoJSON order.
type ShapeLine struct {
	DirectionID int          `json:"directionId"`
	ShapeID     string       `json:"shapeId"`
	Coordinates [][2]float64 `json:"coordinates"`
}

// StopSchedule holds upcoming departures and a full hour-by-minute timetable grid.
type StopSchedule struct {
	Feed        string      `json:"feed"`
	RouteID     string      `json:"routeId"`
	DirectionID int         `json:"directionId"`
	StopID      string      `json:"stopId"`
	StopName    string      `json:"stopName"`
	DayType     string      `json:"dayType"`
	ServiceDate string      `json:"serviceDate"`
	Upcoming    []Departure `json:"upcoming"`
	Timetable   []HourRow   `json:"timetable"`
}

// Departure describes a single scheduled (and optionally live-enriched) departure.
type Departure struct {
	TripID        string `json:"tripId"`
	StopSeq       int    `json:"stopSeq"`
	StopID        string `json:"stopId"`
	Headsign      string `json:"headsign"`
	ScheduledSec  int    `json:"scheduledSec"`
	ScheduledTime string `json:"scheduledTime"`
	LiveTime      string `json:"liveTime,omitempty"`
	DelaySec      *int   `json:"delaySec,omitempty"`
	IsLive        bool   `json:"isLive"`
	MinutesUntil  int    `json:"minutesUntil"`
}

// HourRow groups departures for a single hour in a classic stop timetable.
type HourRow struct {
	Hour    int          `json:"hour"`
	Entries []MinuteItem `json:"entries"`
}

// MinuteItem represents one departure minute within an HourRow.
type MinuteItem struct {
	Minute   string `json:"minute"`
	Headsign string `json:"headsign,omitempty"`
}

// TripMeta is the compact in-memory lookup entry used by the real-time poller.
type TripMeta struct {
	Feed        string
	RouteID     string
	ShortName   string
	Headsign    string
	DirectionID int
	Mode        string
	IsNight     bool
	Operator    string
	Color       string
}

// RouteMeta is the fallback lookup entry when a real-time trip_id is missing from static GTFS.
type RouteMeta struct {
	Feed      string
	RouteID   string
	ShortName string
	Mode      string
	IsNight   bool
	Operator  string
	Color     string
}

// StopMeta is the compact stop lookup entry used by the real-time poller.
type StopMeta struct {
	Name string
	Lat  float64
	Lon  float64
}

// RealtimeLookup holds pre-indexed static GTFS metadata in memory for O(1) enrichment.
type RealtimeLookup struct {
	Trips  map[string]TripMeta
	Routes map[string]RouteMeta
	Stops  map[string]StopMeta
}

// LookupKey builds a collision-free composite map key scoped by feed.
func LookupKey(feed, id string) string {
	return feed + "\x00" + id
}
