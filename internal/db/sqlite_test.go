package db

import (
	"context"
	"path/filepath"
	"testing"
	"time"
)

func openTestStore(t *testing.T) *SQLiteStore {
	t.Helper()
	s, err := OpenSQLite(filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatalf("OpenSQLite failed: %v", err)
	}
	t.Cleanup(func() { _ = s.Close() })
	return s
}

func TestMultiFeedIsolationAndNaturalSort(t *testing.T) {
	ctx := context.Background()
	s := openTestStore(t)

	// Same route_id "1" in both T and A feeds must not collide.
	err := s.ReplaceFeed(ctx, "T", FeedMeta{ETag: "e1"}, func(w FeedWriter) error {
		_ = w.InsertRoute(RouteRecord{Feed: "T", RouteID: "1", ShortName: "10", RouteType: 0, Mode: "tram", Operator: "MPK Kraków"})
		_ = w.InsertRoute(RouteRecord{Feed: "T", RouteID: "2", ShortName: "2", RouteType: 0, Mode: "tram", Operator: "MPK Kraków"})
		_ = w.InsertTrip(TripRecord{Feed: "T", TripID: "t1", RouteID: "1", ServiceID: "svc1", DirectionID: 0, Headsign: "Pleszów"})
		_ = w.InsertTrip(TripRecord{Feed: "T", TripID: "t2", RouteID: "1", ServiceID: "svc1", DirectionID: 1, Headsign: "Salwator"})
		return nil
	})
	if err != nil {
		t.Fatalf("ReplaceFeed T failed: %v", err)
	}

	err = s.ReplaceFeed(ctx, "A", FeedMeta{ETag: "e2"}, func(w FeedWriter) error {
		_ = w.InsertRoute(RouteRecord{Feed: "A", RouteID: "1", ShortName: "139", RouteType: 3, Mode: "bus", Operator: "MPK Kraków"})
		_ = w.InsertRoute(RouteRecord{Feed: "A", RouteID: "2", ShortName: "LR0", RouteType: 3, Mode: "bus", Operator: "MPK Kraków"})
		_ = w.InsertTrip(TripRecord{Feed: "A", TripID: "t1", RouteID: "1", ServiceID: "svc1", DirectionID: 0, Headsign: "Mydlniki"})
		return nil
	})
	if err != nil {
		t.Fatalf("ReplaceFeed A failed: %v", err)
	}

	lines, err := s.ListLines(ctx)
	if err != nil {
		t.Fatalf("ListLines failed: %v", err)
	}
	if len(lines) != 4 {
		t.Fatalf("expected 4 lines, got %d", len(lines))
	}
	gotOrder := []string{lines[0].ShortName, lines[1].ShortName, lines[2].ShortName, lines[3].ShortName}
	wantOrder := []string{"2", "10", "139", "LR0"}
	for i := range wantOrder {
		if gotOrder[i] != wantOrder[i] {
			t.Fatalf("expected order %v, got %v", wantOrder, gotOrder)
		}
	}
	if len(lines[1].Endpoints) != 2 || lines[1].Endpoints[0] != "Pleszów" {
		t.Fatalf("unexpected endpoints for tram 10: %v", lines[1].Endpoints)
	}

	lookup, err := s.BuildRealtimeLookup(ctx)
	if err != nil {
		t.Fatalf("BuildRealtimeLookup failed: %v", err)
	}
	if lookup.Trips[LookupKey("T", "t1")].ShortName != "10" {
		t.Fatalf("expected T:t1 -> 10, got %+v", lookup.Trips[LookupKey("T", "t1")])
	}
	if lookup.Trips[LookupKey("A", "t1")].ShortName != "139" {
		t.Fatalf("expected A:t1 -> 139, got %+v", lookup.Trips[LookupKey("A", "t1")])
	}
}

func TestPostMidnightAndDayTypeSchedule(t *testing.T) {
	ctx := context.Background()
	s := openTestStore(t)

	// Monday 2026-12-21 00:30 local time; yesterday was Sunday 2026-12-20.
	loc, _ := time.LoadLocation("Europe/Warsaw")
	if loc == nil {
		loc = time.FixedZone("CET", 3600)
	}
	now := time.Date(2026, 12, 21, 0, 30, 0, 0, loc)

	err := s.ReplaceFeed(ctx, "A", FeedMeta{}, func(w FeedWriter) error {
		_ = w.InsertRoute(RouteRecord{Feed: "A", RouteID: "r601", ShortName: "601", RouteType: 3, Mode: "bus", IsNight: true, Operator: "MPK Kraków"})
		_ = w.InsertStop(StopRecord{Feed: "A", StopID: "s1", Name: "Teatr Bagatela", Lat: 50.064, Lon: 19.932})
		_ = w.InsertStop(StopRecord{Feed: "A", StopID: "s2", Name: "Dworzec Główny", Lat: 50.068, Lon: 19.948})
		_ = w.InsertCalendar(CalendarRecord{
			Feed: "A", ServiceID: "sun", Sunday: 1, StartDate: "20261201", EndDate: "20261231",
		})
		_ = w.InsertCalendar(CalendarRecord{
			Feed: "A", ServiceID: "wkd", Monday: 1, Tuesday: 1, Wednesday: 1, Thursday: 1, Friday: 1,
			StartDate: "20261201", EndDate: "20261231",
		})
		// Sunday exception adds an extra service on Monday? No, removes nothing here.
		_ = w.InsertTrip(TripRecord{Feed: "A", TripID: "t_sun", RouteID: "r601", ServiceID: "sun", DirectionID: 0, Headsign: "Mydlniki"})
		_ = w.InsertStopTime(StopTimeRecord{Feed: "A", TripID: "t_sun", StopSeq: 1, StopID: "s1", ArrivalSec: 25*3600 + 10*60, DepartureSec: 25*3600 + 10*60})
		_ = w.InsertStopTime(StopTimeRecord{Feed: "A", TripID: "t_sun", StopSeq: 2, StopID: "s2", ArrivalSec: 25*3600 + 18*60, DepartureSec: 25*3600 + 18*60})

		_ = w.InsertTrip(TripRecord{Feed: "A", TripID: "t_wkd", RouteID: "r601", ServiceID: "wkd", DirectionID: 0, Headsign: "Mydlniki"})
		_ = w.InsertStopTime(StopTimeRecord{Feed: "A", TripID: "t_wkd", StopSeq: 1, StopID: "s1", ArrivalSec: 1*3600 + 5*60, DepartureSec: 1*3600 + 5*60})
		_ = w.InsertStopTime(StopTimeRecord{Feed: "A", TripID: "t_wkd", StopSeq: 2, StopID: "s2", ArrivalSec: 1*3600 + 13*60, DepartureSec: 1*3600 + 13*60})
		return nil
	})
	if err != nil {
		t.Fatalf("ReplaceFeed failed: %v", err)
	}

	sched, err := s.GetStopSchedule(ctx, "A", "r601", 0, "s1", "today", now)
	if err != nil {
		t.Fatalf("GetStopSchedule failed: %v", err)
	}
	if len(sched.Upcoming) != 2 {
		t.Fatalf("expected 2 upcoming departures (today + yesterday post-midnight), got %+v", sched.Upcoming)
	}
	if sched.Upcoming[0].ScheduledTime != "01:05" || sched.Upcoming[1].ScheduledTime != "01:10" {
		t.Fatalf("unexpected upcoming times: %+v", sched.Upcoming)
	}
	if sched.Upcoming[0].MinutesUntil != 35 {
		t.Fatalf("expected 35 min until 01:05, got %d", sched.Upcoming[0].MinutesUntil)
	}

	sunSched, err := s.GetStopSchedule(ctx, "A", "r601", 0, "s1", "sunday", now)
	if err != nil {
		t.Fatalf("GetStopSchedule sunday failed: %v", err)
	}
	if len(sunSched.Timetable) != 1 || sunSched.Timetable[0].Hour != 1 || sunSched.Timetable[0].Entries[0].Minute != "10" {
		t.Fatalf("unexpected sunday timetable: %+v", sunSched.Timetable)
	}
}
