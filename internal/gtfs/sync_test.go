package gtfs

import (
	"archive/zip"
	"bytes"
	"context"
	"io"
	"net/http"
	"path/filepath"
	"testing"
	"time"

	"github.com/ewanescence/krakow-transport/internal/db"
)

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(r *http.Request) (*http.Response, error) {
	return f(r)
}

func buildTestGTFSZip(t *testing.T) []byte {
	t.Helper()
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	files := map[string]string{
		"routes.txt": "\ufeffroute_id,route_short_name,route_long_name,route_type,route_color\n" +
			"r64,64,Night Tram,0,3B82F6\n" +
			"r4,4,Day Tram,0,0284C7\n",
		"stops.txt": "stop_id,stop_code,stop_name,stop_lat,stop_lon\n" +
			"s1,01,Bronowice Małe,50.086,19.893\n" +
			"s2,02,Teatr Bagatela,50.064,19.932\n",
		"calendar.txt": "service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\n" +
			"svc,1,1,1,1,1,1,1,20260101,20261231\n",
		"trips.txt": "trip_id,route_id,service_id,direction_id,trip_headsign,shape_id\n" +
			"t1,r4,svc,0,Teatr Bagatela,sh1\n",
		"shapes.txt": "shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence\n" +
			"sh1,50.086,19.893,1\n" +
			"sh1,50.064,19.932,2\n",
		"stop_times.txt": "trip_id,arrival_time,departure_time,stop_id,stop_sequence\n" +
			"t1,08:00:00,08:00:00,s1,1\n" +
			"t1,08:15:00,08:15:00,s2,2\n",
	}
	for name, content := range files {
		w, err := zw.Create(name)
		if err != nil {
			t.Fatalf("create %s: %v", name, err)
		}
		if _, err := w.Write([]byte(content)); err != nil {
			t.Fatalf("write %s: %v", name, err)
		}
	}
	if err := zw.Close(); err != nil {
		t.Fatalf("close zip: %v", err)
	}
	return buf.Bytes()
}

func TestSyncFeedAndNotModified(t *testing.T) {
	zipBytes := buildTestGTFSZip(t)
	hits := 0
	client := &http.Client{
		Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
			hits++
			hdr := make(http.Header)
			if r.Header.Get("If-None-Match") == `"v1"` {
				return &http.Response{
					StatusCode: http.StatusNotModified,
					Header:     hdr,
					Body:       io.NopCloser(bytes.NewReader(nil)),
					Request:    r,
				}, nil
			}
			hdr.Set("ETag", `"v1"`)
			return &http.Response{
				StatusCode: http.StatusOK,
				Header:     hdr,
				Body:       io.NopCloser(bytes.NewReader(zipBytes)),
				Request:    r,
			}, nil
		}),
	}

	store, err := db.OpenSQLite(filepath.Join(t.TempDir(), "gtfs.db"))
	if err != nil {
		t.Fatalf("OpenSQLite failed: %v", err)
	}
	defer func() { _ = store.Close() }()

	syncer := NewSyncer(store, "https://gtfs.local.test", nil, nil)
	syncer.client = client
	spec := FeedSpec{Feed: "T", Filename: "GTFS_KRK_T.zip", Mode: "tram", Operator: "MPK Kraków"}

	changed, err := syncer.SyncFeed(context.Background(), spec)
	if err != nil || !changed {
		t.Fatalf("first sync expected changed=true, err=nil; got changed=%v err=%v", changed, err)
	}

	changed, err = syncer.SyncFeed(context.Background(), spec)
	if err != nil || changed {
		t.Fatalf("second sync expected changed=false (304), err=nil; got changed=%v err=%v", changed, err)
	}
	if hits != 2 {
		t.Fatalf("expected 2 requests, got %d", hits)
	}

	lines, err := store.ListLines(context.Background())
	if err != nil || len(lines) != 2 {
		t.Fatalf("expected 2 lines, got %+v err=%v", lines, err)
	}
	if lines[0].ShortName != "4" || lines[0].IsNight {
		t.Fatalf("expected line 4 day tram first, got %+v", lines[0])
	}
	if lines[1].ShortName != "64" || !lines[1].IsNight {
		t.Fatalf("expected line 64 night tram second, got %+v", lines[1])
	}

	detail, err := store.GetLineDetail(context.Background(), "T", "r4", time.Date(2026, 12, 21, 10, 0, 0, 0, time.UTC))
	if err != nil {
		t.Fatalf("GetLineDetail failed: %v", err)
	}
	if len(detail.Directions) != 1 || len(detail.Directions[0].Stops) != 2 {
		t.Fatalf("unexpected directions: %+v", detail.Directions)
	}
	if len(detail.Shapes) != 1 || len(detail.Shapes[0].Coordinates) != 2 {
		t.Fatalf("unexpected shapes: %+v", detail.Shapes)
	}
}

func TestIsNightLineAndParseTime(t *testing.T) {
	if !IsNightLine("tram", "64") || IsNightLine("tram", "50") {
		t.Fatal("unexpected tram night classification")
	}
	if !IsNightLine("bus", "601") || !IsNightLine("bus", "904") || IsNightLine("bus", "66") || IsNightLine("bus", "139") {
		t.Fatal("unexpected bus night classification")
	}
	sec, ok := parseGTFSTime("25:10:30")
	if !ok || sec != 25*3600+10*60+30 {
		t.Fatalf("unexpected parsed time: %d %v", sec, ok)
	}
	if _, ok := parseGTFSTime("bad"); ok {
		t.Fatal("expected invalid time to fail")
	}
}
