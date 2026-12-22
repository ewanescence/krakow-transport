package realtime

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"math"
	"net/http"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/ewanescence/krakow-transport/internal/db"
	"github.com/ewanescence/krakow-transport/internal/gtfsrt"
)

var rtFeeds = []string{"T", "A", "M"}

// Vehicle is the enriched live transit vehicle sent to API and SSE clients.
type Vehicle struct {
	ID                  string  `json:"id"`
	Feed                string  `json:"feed"`
	RouteID             string  `json:"routeId"`
	ShortName           string  `json:"shortName"`
	TripID              string  `json:"tripId,omitempty"`
	DirectionID         int     `json:"directionId"`
	Headsign            string  `json:"headsign,omitempty"`
	Mode                string  `json:"mode"`
	IsNight             bool    `json:"isNight"`
	Operator            string  `json:"operator"`
	Label               string  `json:"label,omitempty"`
	Lat                 float64 `json:"lat"`
	Lon                 float64 `json:"lon"`
	Bearing             float64 `json:"bearing"`
	Speed               float64 `json:"speed,omitempty"`
	CurrentStopSequence uint32  `json:"currentStopSequence,omitempty"`
	NextStopID          string  `json:"nextStopId,omitempty"`
	NextStopName        string  `json:"nextStopName,omitempty"`
	DelaySec            *int    `json:"delaySec,omitempty"`
	Timestamp           int64   `json:"timestamp"`
}

// Snapshot is the JSON payload broadcast over SSE and returned by /api/vehicles.
type Snapshot struct {
	UpdatedAt string    `json:"updatedAt"`
	Vehicles  []Vehicle `json:"vehicles"`
}

// Alert is an active service disruption linked to one or more routes.
type Alert struct {
	ID         string   `json:"id"`
	Feed       string   `json:"feed"`
	RouteIDs   []string `json:"routeIds"`
	HeaderPL   string   `json:"headerPl,omitempty"`
	HeaderEN   string   `json:"headerEn,omitempty"`
	DescPL     string   `json:"descPl,omitempty"`
	DescEN     string   `json:"descEn,omitempty"`
	URL        string   `json:"url,omitempty"`
	ActiveFrom int64    `json:"activeFrom,omitempty"`
	ActiveTo   int64    `json:"activeTo,omitempty"`
}

// FeedStatus reports the latest polling health for a single operator feed.
type FeedStatus struct {
	Feed         string `json:"feed"`
	LastSuccess  string `json:"lastSuccess,omitempty"`
	VehicleCount int    `json:"vehicleCount"`
	AlertCount   int    `json:"alertCount"`
	LastError    string `json:"lastError,omitempty"`
}

// FeedHealth aggregates per-feed health and total active vehicles.
type FeedHealth struct {
	ActiveVehicles int          `json:"activeVehicles"`
	SSEClients     int          `json:"sseClients"`
	Feeds          []FeedStatus `json:"feeds"`
}

type cachedVehicle struct {
	vehicle  Vehicle
	lastSeen time.Time
}

type tripDelayInfo struct {
	tripDelay  *int
	byStopSeq  map[uint32]stopDelay
	byStopID   map[string]stopDelay
	nextStopID string
}

type stopDelay struct {
	delaySec *int
	timeSec  *int64
}

// Service polls ZTP Kraków GTFS-RT endpoints, enriches positions with static GTFS,
// caches vehicles with a TTL to prevent flicker, and broadcasts SSE snapshots.
type Service struct {
	store      db.Store
	baseURL    string
	vehicleTTL time.Duration
	client     *http.Client
	hub        *Hub
	logger     *slog.Logger
	nowFn      func() time.Time

	mu         sync.RWMutex
	lookup     *db.RealtimeLookup
	cache      map[string]cachedVehicle
	delays     map[string]tripDelayInfo
	alerts     []Alert
	snapshot   Snapshot
	feedStatus map[string]FeedStatus
}

// NewService constructs a real-time polling service.
func NewService(store db.Store, baseURL string, vehicleTTL time.Duration, hub *Hub, logger *slog.Logger) *Service {
	if hub == nil {
		hub = NewHub()
	}
	if logger == nil {
		logger = slog.Default()
	}
	if vehicleTTL <= 0 {
		vehicleTTL = 90 * time.Second
	}
	status := make(map[string]FeedStatus, len(rtFeeds))
	for _, f := range rtFeeds {
		status[f] = FeedStatus{Feed: f}
	}
	return &Service{
		store:      store,
		baseURL:    strings.TrimRight(baseURL, "/"),
		vehicleTTL: vehicleTTL,
		client:     &http.Client{Timeout: 8 * time.Second},
		hub:        hub,
		logger:     logger,
		nowFn:      time.Now,
		lookup: &db.RealtimeLookup{
			Trips:  map[string]db.TripMeta{},
			Routes: map[string]db.RouteMeta{},
			Stops:  map[string]db.StopMeta{},
		},
		cache:      make(map[string]cachedVehicle),
		delays:     make(map[string]tripDelayInfo),
		snapshot:   Snapshot{Vehicles: []Vehicle{}},
		feedStatus: status,
	}
}

// Hub returns the underlying SSE broadcast hub.
func (s *Service) Hub() *Hub {
	return s.hub
}

// ReloadLookup refreshes the in-memory static GTFS lookup from Store.
func (s *Service) ReloadLookup(ctx context.Context) error {
	lookup, err := s.store.BuildRealtimeLookup(ctx)
	if err != nil {
		return err
	}
	s.mu.Lock()
	s.lookup = lookup
	s.mu.Unlock()
	s.logger.Info("realtime lookup reloaded", "trips", len(lookup.Trips), "routes", len(lookup.Routes), "stops", len(lookup.Stops))
	return nil
}

// RunLoop polls ZTP immediately and repeats every interval until ctx is cancelled.
func (s *Service) RunLoop(ctx context.Context, interval time.Duration) {
	if err := s.ReloadLookup(ctx); err != nil {
		s.logger.Warn("initial realtime lookup failed", "err", err)
	}
	s.PollOnce(ctx)

	ticker := time.NewTicker(interval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			s.PollOnce(ctx)
		}
	}
}

type feedFetchResult struct {
	feed     string
	kind     string // "vp", "tu", "al"
	entities []gtfsrt.FeedEntity
	err      error
}

// PollOnce concurrently fetches all 9 ZTP protobuf feeds, merges state, and broadcasts SSE.
func (s *Service) PollOnce(ctx context.Context) {
	var wg sync.WaitGroup
	results := make(chan feedFetchResult, len(rtFeeds)*3)

	endpoints := []struct {
		kind   string
		prefix string
	}{
		{"vp", "VehiclePositions"},
		{"tu", "TripUpdates"},
		{"al", "ServiceAlerts"},
	}

	for _, feed := range rtFeeds {
		for _, ep := range endpoints {
			wg.Add(1)
			go func(f, kind, prefix string) {
				defer wg.Done()
				url := fmt.Sprintf("%s/%s_%s.pb", s.baseURL, prefix, f)
				entities, err := s.fetchPB(ctx, url)
				results <- feedFetchResult{feed: f, kind: kind, entities: entities, err: err}
			}(feed, ep.kind, ep.prefix)
		}
	}
	wg.Wait()
	close(results)

	now := s.nowFn()
	nowUnix := uint64(now.Unix())

	newDelays := make(map[string]tripDelayInfo)
	tuOK := make(map[string]bool)
	alOK := make(map[string]bool)
	vpResults := make(map[string]feedFetchResult)
	newAlertsByFeed := make(map[string][]Alert)
	errorsByFeed := make(map[string][]string)

	for res := range results {
		if res.err != nil {
			errorsByFeed[res.feed] = append(errorsByFeed[res.feed], fmt.Sprintf("%s: %v", res.kind, res.err))
			continue
		}
		switch res.kind {
		case "tu":
			tuOK[res.feed] = true
			parseTripUpdates(res.feed, res.entities, newDelays)
		case "al":
			alOK[res.feed] = true
			newAlertsByFeed[res.feed] = parseAlerts(res.feed, res.entities, nowUnix)
		case "vp":
			vpResults[res.feed] = res
		}
	}

	s.mu.Lock()
	lookup := s.lookup

	// Retain previous delays for any feed whose TripUpdates request failed transiently.
	mergedDelays := make(map[string]tripDelayInfo, len(newDelays)+len(s.delays))
	for k, v := range s.delays {
		feed := k[:1]
		if !tuOK[feed] {
			mergedDelays[k] = v
		}
	}
	for k, v := range newDelays {
		mergedDelays[k] = v
	}
	s.delays = mergedDelays

	// Retain previous alerts for feeds whose ServiceAlerts request failed transiently.
	var mergedAlerts []Alert
	for _, a := range s.alerts {
		if !alOK[a.Feed] {
			mergedAlerts = append(mergedAlerts, a)
		}
	}
	for _, f := range rtFeeds {
		if alOK[f] {
			mergedAlerts = append(mergedAlerts, newAlertsByFeed[f]...)
		}
	}
	s.alerts = mergedAlerts

	// Merge fresh VehiclePositions into TTL cache.
	feedVPCount := make(map[string]int)
	for _, feed := range rtFeeds {
		res, ok := vpResults[feed]
		if !ok {
			continue
		}
		for _, ent := range res.entities {
			if ent.IsDeleted || ent.Vehicle == nil || ent.Vehicle.Position == nil {
				continue
			}
			vp := ent.Vehicle
			lat := float64(vp.Position.Latitude)
			lon := float64(vp.Position.Longitude)
			if lat < 49.0 || lat > 51.0 || lon < 19.0 || lon > 21.0 {
				continue
			}
			vehKey := vp.Vehicle.ID
			if vehKey == "" {
				vehKey = vp.Vehicle.Label
			}
			if vehKey == "" {
				vehKey = ent.ID
			}
			if vehKey == "" {
				continue
			}
			cacheKey := feed + ":" + vehKey
			prev, hasPrev := s.cache[cacheKey]

			v := enrichVehicle(feed, cacheKey, vp, lookup, mergedDelays)
			if vp.Position.Bearing != nil && *vp.Position.Bearing > 0 {
				v.Bearing = float64(*vp.Position.Bearing)
			} else if hasPrev {
				if haversineMeters(prev.vehicle.Lat, prev.vehicle.Lon, v.Lat, v.Lon) > 10 {
					v.Bearing = computeBearing(prev.vehicle.Lat, prev.vehicle.Lon, v.Lat, v.Lon)
				} else {
					v.Bearing = prev.vehicle.Bearing
				}
			}

			s.cache[cacheKey] = cachedVehicle{vehicle: v, lastSeen: now}
			feedVPCount[feed]++
		}
	}

	// Evict expired vehicles and build sorted snapshot.
	cutoff := now.Add(-s.vehicleTTL)
	vehicles := make([]Vehicle, 0, len(s.cache))
	activePerFeed := make(map[string]int)
	for k, cv := range s.cache {
		if cv.lastSeen.Before(cutoff) {
			delete(s.cache, k)
			continue
		}
		vehicles = append(vehicles, cv.vehicle)
		activePerFeed[cv.vehicle.Feed]++
	}
	sort.Slice(vehicles, func(i, j int) bool {
		return vehicles[i].ID < vehicles[j].ID
	})

	alertPerFeed := make(map[string]int)
	for _, a := range s.alerts {
		alertPerFeed[a.Feed]++
	}
	for _, f := range rtFeeds {
		st := s.feedStatus[f]
		st.VehicleCount = activePerFeed[f]
		st.AlertCount = alertPerFeed[f]
		if errs := errorsByFeed[f]; len(errs) > 0 {
			st.LastError = strings.Join(errs, "; ")
		} else {
			st.LastError = ""
		}
		if _, ok := vpResults[f]; ok {
			st.LastSuccess = now.UTC().Format(time.RFC3339)
		}
		s.feedStatus[f] = st
	}

	snap := Snapshot{
		UpdatedAt: now.UTC().Format(time.RFC3339),
		Vehicles:  vehicles,
	}
	s.snapshot = snap
	s.mu.Unlock()

	if payload, err := json.Marshal(snap); err == nil {
		s.hub.Broadcast(payload)
	}
}

func (s *Service) fetchPB(ctx context.Context, url string) ([]gtfsrt.FeedEntity, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "krakow-transport/1.0 (+https://github.com/ewanescence/krakow-transport)")

	resp, err := s.client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("status %d", resp.StatusCode)
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, 16<<20))
	if err != nil {
		return nil, err
	}
	msg, err := gtfsrt.DecodeFeedMessage(body)
	if err != nil {
		return nil, err
	}
	return msg.Entities, nil
}

func parseTripUpdates(feed string, entities []gtfsrt.FeedEntity, out map[string]tripDelayInfo) {
	for _, ent := range entities {
		if ent.IsDeleted || ent.TripUpdate == nil || ent.TripUpdate.Trip.TripID == "" {
			continue
		}
		tu := ent.TripUpdate
		info := tripDelayInfo{
			byStopSeq: make(map[uint32]stopDelay, len(tu.StopTimeUpdates)),
			byStopID:  make(map[string]stopDelay, len(tu.StopTimeUpdates)),
		}
		if tu.Delay != nil {
			d := int(*tu.Delay)
			info.tripDelay = &d
		}
		for i, stu := range tu.StopTimeUpdates {
			if i == 0 && stu.StopID != "" {
				info.nextStopID = stu.StopID
			}
			var sd stopDelay
			if stu.Departure != nil {
				if stu.Departure.Delay != nil {
					d := int(*stu.Departure.Delay)
					sd.delaySec = &d
				}
				if stu.Departure.Time != nil {
					t := *stu.Departure.Time
					sd.timeSec = &t
				}
			} else if stu.Arrival != nil {
				if stu.Arrival.Delay != nil {
					d := int(*stu.Arrival.Delay)
					sd.delaySec = &d
				}
				if stu.Arrival.Time != nil {
					t := *stu.Arrival.Time
					sd.timeSec = &t
				}
			}
			if stu.StopSequence > 0 {
				info.byStopSeq[stu.StopSequence] = sd
			}
			if stu.StopID != "" {
				info.byStopID[stu.StopID] = sd
			}
		}
		out[db.LookupKey(feed, tu.Trip.TripID)] = info
	}
}

func parseAlerts(feed string, entities []gtfsrt.FeedEntity, nowUnix uint64) []Alert {
	var out []Alert
	for _, ent := range entities {
		if ent.IsDeleted || ent.Alert == nil {
			continue
		}
		al := ent.Alert
		active := len(al.ActivePeriods) == 0
		var activeFrom, activeTo int64
		for _, p := range al.ActivePeriods {
			startOK := p.Start == 0 || p.Start <= nowUnix
			endOK := p.End == 0 || p.End >= nowUnix
			if startOK && endOK {
				active = true
				activeFrom = int64(p.Start)
				activeTo = int64(p.End)
				break
			}
		}
		if !active {
			continue
		}

		seen := make(map[string]bool)
		var routeIDs []string
		for _, ie := range al.InformedEntities {
			if ie.RouteID != "" && !seen[ie.RouteID] {
				seen[ie.RouteID] = true
				routeIDs = append(routeIDs, ie.RouteID)
			}
		}
		if len(routeIDs) == 0 {
			continue
		}
		out = append(out, Alert{
			ID:         feed + ":" + ent.ID,
			Feed:       feed,
			RouteIDs:   routeIDs,
			HeaderPL:   al.HeaderText.Text("pl"),
			HeaderEN:   al.HeaderText.Text("en"),
			DescPL:     al.DescriptionText.Text("pl"),
			DescEN:     al.DescriptionText.Text("en"),
			URL:        al.URL.Text("pl"),
			ActiveFrom: activeFrom,
			ActiveTo:   activeTo,
		})
	}
	return out
}

func enrichVehicle(feed, id string, vp *gtfsrt.VehiclePosition, lookup *db.RealtimeLookup, delays map[string]tripDelayInfo) Vehicle {
	v := Vehicle{
		ID:                  id,
		Feed:                feed,
		TripID:              vp.Trip.TripID,
		RouteID:             vp.Trip.RouteID,
		Label:               vp.Vehicle.Label,
		Lat:                 float64(vp.Position.Latitude),
		Lon:                 float64(vp.Position.Longitude),
		CurrentStopSequence: vp.CurrentStopSequence,
		NextStopID:          vp.StopID,
		Timestamp:           int64(vp.Timestamp),
		Mode:                defaultMode(feed),
		Operator:            defaultOperator(feed),
		ShortName:           vp.Trip.RouteID,
		DirectionID:         0,
	}
	if vp.Trip.DirectionID != nil {
		v.DirectionID = int(*vp.Trip.DirectionID)
	}
	if vp.Position.Speed != nil {
		v.Speed = float64(*vp.Position.Speed)
	}

	// Primary match: (feed, trip_id). Fallback: (feed, route_id).
	if vp.Trip.TripID != "" {
		if tm, ok := lookup.Trips[db.LookupKey(feed, vp.Trip.TripID)]; ok {
			v.RouteID = tm.RouteID
			v.ShortName = tm.ShortName
			v.Headsign = tm.Headsign
			v.DirectionID = tm.DirectionID
			v.Mode = tm.Mode
			v.IsNight = tm.IsNight
			v.Operator = tm.Operator
		} else if vp.Trip.RouteID != "" {
			if rm, ok := lookup.Routes[db.LookupKey(feed, vp.Trip.RouteID)]; ok {
				v.ShortName = rm.ShortName
				v.Mode = rm.Mode
				v.IsNight = rm.IsNight
				v.Operator = rm.Operator
			}
		}
	} else if vp.Trip.RouteID != "" {
		if rm, ok := lookup.Routes[db.LookupKey(feed, vp.Trip.RouteID)]; ok {
			v.ShortName = rm.ShortName
			v.Mode = rm.Mode
			v.IsNight = rm.IsNight
			v.Operator = rm.Operator
		}
	}

	// Overlay delay and next stop from TripUpdates.
	if vp.Trip.TripID != "" {
		if td, ok := delays[db.LookupKey(feed, vp.Trip.TripID)]; ok {
			if td.tripDelay != nil {
				d := *td.tripDelay
				v.DelaySec = &d
			}
			if v.NextStopID == "" && td.nextStopID != "" {
				v.NextStopID = td.nextStopID
			}
			if sd, ok := td.byStopSeq[vp.CurrentStopSequence]; ok && sd.delaySec != nil {
				d := *sd.delaySec
				v.DelaySec = &d
			} else if sd, ok := td.byStopID[v.NextStopID]; ok && sd.delaySec != nil {
				d := *sd.delaySec
				v.DelaySec = &d
			}
		}
	}

	if v.NextStopID != "" {
		if sm, ok := lookup.Stops[db.LookupKey(feed, v.NextStopID)]; ok {
			v.NextStopName = sm.Name
		}
	}
	return v
}

// Snapshot returns the latest enriched vehicle snapshot.
func (s *Service) Snapshot() Snapshot {
	s.mu.RLock()
	defer s.mu.RUnlock()
	out := Snapshot{
		UpdatedAt: s.snapshot.UpdatedAt,
		Vehicles:  make([]Vehicle, len(s.snapshot.Vehicles)),
	}
	copy(out.Vehicles, s.snapshot.Vehicles)
	return out
}

// VehiclesByLine returns active vehicles matching a specific (feed, routeID).
func (s *Service) VehiclesByLine(feed, routeID string) []Vehicle {
	s.mu.RLock()
	defer s.mu.RUnlock()
	out := []Vehicle{}
	for _, v := range s.snapshot.Vehicles {
		if v.Feed == feed && v.RouteID == routeID {
			out = append(out, v)
		}
	}
	return out
}

// ActiveCounts returns the count of active vehicles keyed by "feed:routeId".
func (s *Service) ActiveCounts() map[string]int {
	s.mu.RLock()
	defer s.mu.RUnlock()
	counts := make(map[string]int)
	for _, v := range s.snapshot.Vehicles {
		counts[v.Feed+":"+v.RouteID]++
	}
	return counts
}

// AlertLines returns a set of "feed:routeId" keys that currently have active alerts.
func (s *Service) AlertLines() map[string]bool {
	s.mu.RLock()
	defer s.mu.RUnlock()
	out := make(map[string]bool)
	for _, a := range s.alerts {
		for _, rid := range a.RouteIDs {
			out[a.Feed+":"+rid] = true
		}
	}
	return out
}

// AlertsByLine returns active service alerts affecting (feed, routeID).
func (s *Service) AlertsByLine(feed, routeID string) []Alert {
	s.mu.RLock()
	defer s.mu.RUnlock()
	out := []Alert{}
	for _, a := range s.alerts {
		if a.Feed != feed {
			continue
		}
		for _, rid := range a.RouteIDs {
			if rid == routeID {
				out = append(out, a)
				break
			}
		}
	}
	return out
}

// ApplyLiveDelays annotates scheduled departures with real-time delay estimates from TripUpdates,
// drops departures whose live vehicle already passed the stop or whose effective departure time
// is more than 30 seconds in the past, re-sorts by effective time, and caps to 12 entries.
func (s *Service) ApplyLiveDelays(feed string, deps []db.Departure, now time.Time) []db.Departure {
	s.mu.RLock()
	defer s.mu.RUnlock()

	passedSeq := make(map[string]uint32)
	for _, cv := range s.cache {
		v := cv.vehicle
		if v.Feed != feed || v.TripID == "" || v.CurrentStopSequence == 0 {
			continue
		}
		if v.CurrentStopSequence > passedSeq[v.TripID] {
			passedSeq[v.TripID] = v.CurrentStopSequence
		}
	}

	nowSec := now.Hour()*3600 + now.Minute()*60 + now.Second()
	dayStart := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, now.Location())

	type enriched struct {
		dep          db.Departure
		effectiveSec int
	}
	kept := make([]enriched, 0, len(deps))

	for _, dep := range deps {
		if seq, ok := passedSeq[dep.TripID]; ok && dep.StopSeq > 0 && seq > uint32(dep.StopSeq) {
			continue
		}

		effectiveSec := dep.ScheduledSec
		if td, ok := s.delays[db.LookupKey(feed, dep.TripID)]; ok {
			var resolved bool
			var d int
			if sd, ok := td.byStopSeq[uint32(dep.StopSeq)]; ok && (sd.delaySec != nil || sd.timeSec != nil) {
				if sd.delaySec != nil {
					d = *sd.delaySec
				} else {
					liveSec := int(time.Unix(*sd.timeSec, 0).In(now.Location()).Sub(dayStart).Seconds())
					d = liveSec - dep.ScheduledSec
				}
				resolved = true
			} else if sd, ok := td.byStopID[dep.StopID]; ok && (sd.delaySec != nil || sd.timeSec != nil) {
				if sd.delaySec != nil {
					d = *sd.delaySec
				} else {
					liveSec := int(time.Unix(*sd.timeSec, 0).In(now.Location()).Sub(dayStart).Seconds())
					d = liveSec - dep.ScheduledSec
				}
				resolved = true
			} else if td.tripDelay != nil {
				d = *td.tripDelay
				resolved = true
			}
			if resolved {
				delayCopy := d
				dep.DelaySec = &delayCopy
				dep.IsLive = true
				liveSec := dep.ScheduledSec + d
				if liveSec < 0 {
					liveSec = 0
				}
				effectiveSec = liveSec
				h := (liveSec / 3600) % 24
				m := (liveSec % 3600) / 60
				dep.LiveTime = fmt.Sprintf("%02d:%02d", h, m)
			}
		}

		if effectiveSec < nowSec-30 {
			continue
		}

		diff := effectiveSec - nowSec
		if diff <= 0 {
			dep.MinutesUntil = 0
		} else {
			dep.MinutesUntil = (diff + 30) / 60
		}
		kept = append(kept, enriched{dep: dep, effectiveSec: effectiveSec})
	}

	sort.Slice(kept, func(i, j int) bool {
		if kept[i].effectiveSec != kept[j].effectiveSec {
			return kept[i].effectiveSec < kept[j].effectiveSec
		}
		return kept[i].dep.ScheduledSec < kept[j].dep.ScheduledSec
	})

	if len(kept) > 12 {
		kept = kept[:12]
	}
	out := make([]db.Departure, len(kept))
	for i, k := range kept {
		out[i] = k.dep
	}
	return out
}

// Status returns per-feed health information.
func (s *Service) Status() FeedHealth {
	s.mu.RLock()
	defer s.mu.RUnlock()
	feeds := make([]FeedStatus, 0, len(rtFeeds))
	for _, f := range rtFeeds {
		feeds = append(feeds, s.feedStatus[f])
	}
	return FeedHealth{
		ActiveVehicles: len(s.snapshot.Vehicles),
		SSEClients:     s.hub.ClientCount(),
		Feeds:          feeds,
	}
}

func defaultMode(feed string) string {
	if feed == "T" {
		return "tram"
	}
	return "bus"
}

func defaultOperator(feed string) string {
	if feed == "M" {
		return "Mobilis"
	}
	return "MPK Kraków"
}

func computeBearing(lat1, lon1, lat2, lon2 float64) float64 {
	rLat1 := lat1 * math.Pi / 180
	rLat2 := lat2 * math.Pi / 180
	dLon := (lon2 - lon1) * math.Pi / 180
	y := math.Sin(dLon) * math.Cos(rLat2)
	x := math.Cos(rLat1)*math.Sin(rLat2) - math.Sin(rLat1)*math.Cos(rLat2)*math.Cos(dLon)
	deg := math.Atan2(y, x) * 180 / math.Pi
	return math.Mod(deg+360, 360)
}

func haversineMeters(lat1, lon1, lat2, lon2 float64) float64 {
	const earthR = 6371000.0
	dLat := (lat2 - lat1) * math.Pi / 180
	dLon := (lon2 - lon1) * math.Pi / 180
	a := math.Sin(dLat/2)*math.Sin(dLat/2) +
		math.Cos(lat1*math.Pi/180)*math.Cos(lat2*math.Pi/180)*math.Sin(dLon/2)*math.Sin(dLon/2)
	return earthR * 2 * math.Atan2(math.Sqrt(a), math.Sqrt(1-a))
}
