package realtime

import (
	"bytes"
	"context"
	"encoding/binary"
	"encoding/json"
	"io"
	"math"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/ewanescence/krakow-transport/internal/db"
)

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(r *http.Request) (*http.Response, error) {
	return f(r)
}

func tag(dst []byte, fieldNo, wire uint64) []byte {
	return binary.AppendUvarint(dst, (fieldNo<<3)|wire)
}
func vf(dst []byte, fieldNo, v uint64) []byte {
	return binary.AppendUvarint(tag(dst, fieldNo, 0), v)
}
func bf(dst []byte, fieldNo uint64, b []byte) []byte {
	dst = binary.AppendUvarint(tag(dst, fieldNo, 2), uint64(len(b)))
	return append(dst, b...)
}
func sf(dst []byte, fieldNo uint64, s string) []byte { return bf(dst, fieldNo, []byte(s)) }
func f32(dst []byte, fieldNo uint64, f float32) []byte {
	dst = tag(dst, fieldNo, 5)
	var b [4]byte
	binary.LittleEndian.PutUint32(b[:], math.Float32bits(f))
	return append(dst, b[:]...)
}

func makeVehicleFeed(tripID, routeID, vehID string, lat, lon float32) []byte {
	var trip []byte
	if tripID != "" {
		trip = sf(trip, 1, tripID)
	}
	if routeID != "" {
		trip = sf(trip, 5, routeID)
	}
	var pos []byte
	pos = f32(pos, 1, lat)
	pos = f32(pos, 2, lon)
	vd := sf(nil, 1, vehID)
	vd = sf(vd, 2, "HY 123")
	var vp []byte
	vp = bf(vp, 1, trip)
	vp = bf(vp, 2, pos)
	vp = vf(vp, 3, 2)
	vp = sf(vp, 7, "stop_1")
	vp = bf(vp, 8, vd)
	ent := sf(nil, 1, vehID)
	ent = bf(ent, 4, vp)
	return bf(nil, 2, ent)
}

func makeTripUpdateFeed(tripID string, delay int32) []byte {
	trip := sf(nil, 1, tripID)
	dep := vf(nil, 1, uint64(int64(delay)))
	stu := vf(nil, 1, 2)
	stu = bf(stu, 3, dep)
	stu = sf(stu, 4, "stop_1")
	tu := bf(nil, 1, trip)
	tu = bf(tu, 2, stu)
	ent := sf(nil, 1, "tu_"+tripID)
	ent = bf(ent, 3, tu)
	return bf(nil, 2, ent)
}

func makeAlertFeed(routeID, pl, en string, start, end uint64) []byte {
	trPL := sf(sf(nil, 1, pl), 2, "pl")
	trEN := sf(sf(nil, 1, en), 2, "en")
	hdr := bf(bf(nil, 1, trPL), 1, trEN)
	period := vf(vf(nil, 1, start), 2, end)
	sel := sf(nil, 2, routeID)
	al := bf(bf(bf(nil, 1, period), 5, sel), 10, hdr)
	ent := sf(nil, 1, "al1")
	ent = bf(ent, 5, al)
	return bf(nil, 2, ent)
}

func TestPollEnrichmentFallbackTTLAndSSE(t *testing.T) {
	now := time.Date(2026, 12, 21, 12, 0, 0, 0, time.UTC)
	svc := NewService(nil, "https://rt.test", 90*time.Second, NewHub(), nil)
	svc.nowFn = func() time.Time { return now }
	svc.lookup = &db.RealtimeLookup{
		Trips: map[string]db.TripMeta{
			db.LookupKey("T", "t1"): {Feed: "T", RouteID: "r50", ShortName: "50", Headsign: "Kurdwanów P+R", DirectionID: 1, Mode: "tram", Operator: "MPK Kraków"},
		},
		Routes: map[string]db.RouteMeta{
			db.LookupKey("T", "r4"): {Feed: "T", RouteID: "r4", ShortName: "4", Mode: "tram", Operator: "MPK Kraków"},
		},
		Stops: map[string]db.StopMeta{
			db.LookupKey("T", "stop_1"): {Name: "Rondo Mogilskie", Lat: 50.065, Lon: 19.958},
		},
	}

	step := 1
	svc.client = &http.Client{
		Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
			var body []byte
			switch {
			case strings.HasSuffix(r.URL.Path, "VehiclePositions_T.pb"):
				if step == 1 {
					// t1 matches trip_id; v2 falls back to route_id r4.
					v1 := makeVehicleFeed("t1", "r50", "v1", 50.060, 19.950)
					v2 := makeVehicleFeed("unknown_trip", "r4", "v2", 50.070, 19.940)
					body = append(v1, v2...)
				} else {
					// v1 moved north-east; v2 temporarily dropped (should stay in TTL cache).
					body = makeVehicleFeed("t1", "r50", "v1", 50.062, 19.952)
				}
			case strings.HasSuffix(r.URL.Path, "TripUpdates_T.pb"):
				body = makeTripUpdateFeed("t1", 180)
			case strings.HasSuffix(r.URL.Path, "ServiceAlerts_T.pb"):
				body = makeAlertFeed("r50", "Utrudnienia", "Disruption", uint64(now.Unix()-60), uint64(now.Unix()+600))
			}
			return &http.Response{
				StatusCode: http.StatusOK,
				Header:     make(http.Header),
				Body:       io.NopCloser(bytes.NewReader(body)),
				Request:    r,
			}, nil
		}),
	}

	ch, unsub := svc.Hub().Subscribe()
	defer unsub()

	svc.PollOnce(context.Background())
	select {
	case msg := <-ch:
		var snap Snapshot
		if err := json.Unmarshal(msg, &snap); err != nil {
			t.Fatalf("bad SSE JSON: %v", err)
		}
		if len(snap.Vehicles) != 2 {
			t.Fatalf("expected 2 vehicles in SSE payload, got %d", len(snap.Vehicles))
		}
	case <-time.After(time.Second):
		t.Fatal("expected SSE broadcast")
	}

	by50 := svc.VehiclesByLine("T", "r50")
	if len(by50) != 1 || by50[0].ShortName != "50" || by50[0].Headsign != "Kurdwanów P+R" || by50[0].NextStopName != "Rondo Mogilskie" {
		t.Fatalf("unexpected tram 50 enrichment: %+v", by50)
	}
	if by50[0].DelaySec == nil || *by50[0].DelaySec != 180 {
		t.Fatalf("expected 180s delay on tram 50, got %+v", by50[0].DelaySec)
	}
	by4 := svc.VehiclesByLine("T", "r4")
	if len(by4) != 1 || by4[0].ShortName != "4" {
		t.Fatalf("expected route_id fallback for tram 4, got %+v", by4)
	}
	alerts := svc.AlertsByLine("T", "r50")
	if len(alerts) != 1 || alerts[0].HeaderPL != "Utrudnienia" || alerts[0].HeaderEN != "Disruption" {
		t.Fatalf("unexpected alerts: %+v", alerts)
	}

	// Second poll 30s later: v2 missing from ZTP response but kept by 90s TTL; v1 gets computed bearing.
	step = 2
	now = now.Add(30 * time.Second)
	svc.PollOnce(context.Background())
	snap := svc.Snapshot()
	if len(snap.Vehicles) != 2 {
		t.Fatalf("expected v2 retained by TTL cache, got %d vehicles", len(snap.Vehicles))
	}
	v1 := svc.VehiclesByLine("T", "r50")[0]
	if v1.Bearing <= 0 || v1.Bearing >= 90 {
		t.Fatalf("expected north-east bearing (0..90), got %v", v1.Bearing)
	}

	// Advance past TTL: v2 must be evicted.
	now = now.Add(100 * time.Second)
	svc.PollOnce(context.Background())
	if len(svc.Snapshot().Vehicles) != 1 {
		t.Fatalf("expected expired v2 evicted, got %d", len(svc.Snapshot().Vehicles))
	}

	// Live delay overlay on scheduled departures.
	deps := []db.Departure{{TripID: "t1", StopSeq: 2, StopID: "stop_1", ScheduledSec: 12*3600 + 5*60}}
	got := svc.ApplyLiveDelays("T", deps, time.Date(2026, 12, 21, 12, 0, 0, 0, time.UTC))
	if len(got) != 1 || !got[0].IsLive || got[0].LiveTime != "12:08" || got[0].MinutesUntil != 8 {
		t.Fatalf("unexpected live delay overlay: %+v", got)
	}
}

func TestApplyLiveDelaysFilteringAndSorting(t *testing.T) {
	now := time.Date(2026, 12, 21, 18, 55, 0, 0, time.UTC)
	nowSec := 18*3600 + 55*60
	delay4m := 240
	absTime := now.Add(3 * time.Minute).Unix()

	svc := NewService(nil, "https://rt.test", 90*time.Second, NewHub(), nil)
	svc.cache = map[string]cachedVehicle{
		"T:v_passed": {
			vehicle:  Vehicle{Feed: "T", TripID: "trip_passed", CurrentStopSequence: 10},
			lastSeen: now,
		},
		"T:v_here": {
			vehicle:  Vehicle{Feed: "T", TripID: "trip_at_stop", CurrentStopSequence: 5},
			lastSeen: now,
		},
	}
	svc.delays = map[string]tripDelayInfo{
		db.LookupKey("T", "trip_late"): {
			byStopSeq: map[uint32]stopDelay{
				5: {delaySec: &delay4m},
			},
			byStopID: map[string]stopDelay{},
		},
		db.LookupKey("T", "trip_abs_time"): {
			byStopSeq: map[uint32]stopDelay{
				5: {timeSec: &absTime},
			},
			byStopID: map[string]stopDelay{},
		},
	}

	deps := []db.Departure{
		{TripID: "trip_expired_sched", StopSeq: 5, StopID: "s5", ScheduledSec: nowSec - 120}, // 2m past, no live -> drop
		{TripID: "trip_grace", StopSeq: 5, StopID: "s5", ScheduledSec: nowSec - 15},          // 15s past -> keep as now
		{TripID: "trip_late", StopSeq: 5, StopID: "s5", ScheduledSec: nowSec - 120},          // 2m past, +4m live -> keep at +2m
		{TripID: "trip_passed", StopSeq: 5, StopID: "s5", ScheduledSec: nowSec + 60},         // veh seq 10 > 5 -> drop
		{TripID: "trip_at_stop", StopSeq: 5, StopID: "s5", ScheduledSec: nowSec + 60},        // veh seq 5 == 5 -> keep at +1m
		{TripID: "trip_abs_time", StopSeq: 5, StopID: "s5", ScheduledSec: nowSec + 30},       // absTime = now+3m -> keep at +3m
	}

	got := svc.ApplyLiveDelays("T", deps, now)
	if len(got) != 4 {
		t.Fatalf("expected 4 kept departures, got %d: %+v", len(got), got)
	}
	wantOrder := []string{"trip_grace", "trip_at_stop", "trip_late", "trip_abs_time"}
	for i, wantID := range wantOrder {
		if got[i].TripID != wantID {
			t.Fatalf("index %d: want %s, got %s (full: %+v)", i, wantID, got[i].TripID, got)
		}
	}
	if got[0].MinutesUntil != 0 {
		t.Fatalf("expected grace trip MinutesUntil=0, got %d", got[0].MinutesUntil)
	}
	if !got[2].IsLive || got[2].MinutesUntil != 2 || got[2].LiveTime != "18:57" {
		t.Fatalf("unexpected late trip: %+v", got[2])
	}
	if !got[3].IsLive || got[3].MinutesUntil != 3 || got[3].LiveTime != "18:58" || got[3].DelaySec == nil || *got[3].DelaySec != 150 {
		t.Fatalf("unexpected abs time trip: %+v", got[3])
	}

	// All expired must return non-nil empty slice.
	empty := svc.ApplyLiveDelays("T", []db.Departure{{TripID: "old", StopSeq: 1, ScheduledSec: nowSec - 90}}, now)
	if empty == nil || len(empty) != 0 {
		t.Fatalf("expected non-nil empty slice, got %#v", empty)
	}
}
