package gtfsrt

import (
	"encoding/binary"
	"math"
	"testing"
)

func appendTag(dst []byte, fieldNo uint64, wire uint64) []byte {
	return binary.AppendUvarint(dst, (fieldNo<<3)|wire)
}

func appendVarintField(dst []byte, fieldNo uint64, v uint64) []byte {
	dst = appendTag(dst, fieldNo, wireVarint)
	return binary.AppendUvarint(dst, v)
}

func appendBytesField(dst []byte, fieldNo uint64, b []byte) []byte {
	dst = appendTag(dst, fieldNo, wireBytes)
	dst = binary.AppendUvarint(dst, uint64(len(b)))
	return append(dst, b...)
}

func appendStringField(dst []byte, fieldNo uint64, s string) []byte {
	return appendBytesField(dst, fieldNo, []byte(s))
}

func appendFloat32Field(dst []byte, fieldNo uint64, f float32) []byte {
	dst = appendTag(dst, fieldNo, wire32Bit)
	var b [4]byte
	binary.LittleEndian.PutUint32(b[:], math.Float32bits(f))
	return append(dst, b[:]...)
}

func appendFloat64Field(dst []byte, fieldNo uint64, f float64) []byte {
	dst = appendTag(dst, fieldNo, wire64Bit)
	var b [8]byte
	binary.LittleEndian.PutUint64(b[:], math.Float64bits(f))
	return append(dst, b[:]...)
}

func TestDecodeFeedMessageVehiclePosition(t *testing.T) {
	var header []byte
	header = appendStringField(header, 1, "2.0")
	header = appendVarintField(header, 3, 1700000000)

	var trip []byte
	trip = appendStringField(trip, 1, "trip_1")
	trip = appendStringField(trip, 5, "route_50")
	trip = appendVarintField(trip, 6, 1)

	var pos []byte
	pos = appendFloat32Field(pos, 1, 50.0647)
	pos = appendFloat32Field(pos, 2, 19.9450)
	pos = appendFloat32Field(pos, 3, 135.5)
	pos = appendFloat64Field(pos, 4, 1234.5)
	pos = appendFloat32Field(pos, 5, 8.2)

	var vehDesc []byte
	vehDesc = appendStringField(vehDesc, 1, "veh_1")
	vehDesc = appendStringField(vehDesc, 2, "HY 842")

	var vp []byte
	vp = appendBytesField(vp, 1, trip)
	vp = appendBytesField(vp, 2, pos)
	vp = appendVarintField(vp, 3, 7)
	vp = appendVarintField(vp, 4, 2)
	vp = appendVarintField(vp, 5, 1700000010)
	vp = appendStringField(vp, 7, "stop_99")
	vp = appendBytesField(vp, 8, vehDesc)
	// Unknown field to verify graceful skipping.
	vp = appendVarintField(vp, 99, 42)
	vp = appendFloat32Field(vp, 100, 1.5)
	vp = appendFloat64Field(vp, 101, 2.5)
	vp = appendStringField(vp, 102, "skipme")

	var entity []byte
	entity = appendStringField(entity, 1, "ent_1")
	entity = appendBytesField(entity, 4, vp)

	var feed []byte
	feed = appendBytesField(feed, 1, header)
	feed = appendBytesField(feed, 2, entity)

	got, err := DecodeFeedMessage(feed)
	if err != nil {
		t.Fatalf("DecodeFeedMessage failed: %v", err)
	}
	if got.Header.Version != "2.0" || got.Header.Timestamp != 1700000000 {
		t.Fatalf("unexpected header: %+v", got.Header)
	}
	if len(got.Entities) != 1 || got.Entities[0].Vehicle == nil {
		t.Fatalf("expected 1 vehicle entity, got %+v", got.Entities)
	}
	gotVP := got.Entities[0].Vehicle
	if gotVP.Trip.TripID != "trip_1" || gotVP.Trip.RouteID != "route_50" {
		t.Fatalf("unexpected trip: %+v", gotVP.Trip)
	}
	if gotVP.Trip.DirectionID == nil || *gotVP.Trip.DirectionID != 1 {
		t.Fatalf("expected direction_id=1, got %v", gotVP.Trip.DirectionID)
	}
	if gotVP.Position == nil || math.Abs(float64(gotVP.Position.Latitude-50.0647)) > 1e-4 {
		t.Fatalf("unexpected position: %+v", gotVP.Position)
	}
	if gotVP.Position.Bearing == nil || *gotVP.Position.Bearing != 135.5 {
		t.Fatalf("unexpected bearing: %v", gotVP.Position.Bearing)
	}
	if gotVP.Vehicle.Label != "HY 842" || gotVP.StopID != "stop_99" {
		t.Fatalf("unexpected vehicle/stop: %+v %q", gotVP.Vehicle, gotVP.StopID)
	}
}

func TestDecodeTripUpdateNegativeDelay(t *testing.T) {
	// Two's complement 64-bit encoding of -120 seconds (protobuf int32).
	neg := int32(-120)
	negU64 := uint64(int64(neg))

	var dep []byte
	dep = appendVarintField(dep, 1, negU64)
	dep = appendVarintField(dep, 2, 1700000500)

	var stu []byte
	stu = appendVarintField(stu, 1, 4)
	stu = appendBytesField(stu, 3, dep)
	stu = appendStringField(stu, 4, "stop_4")

	var trip []byte
	trip = appendStringField(trip, 1, "trip_2")
	trip = appendStringField(trip, 5, "route_4")

	var tu []byte
	tu = appendBytesField(tu, 1, trip)
	tu = appendBytesField(tu, 2, stu)
	tu = appendVarintField(tu, 5, negU64)

	var entity []byte
	entity = appendStringField(entity, 1, "tu_1")
	entity = appendBytesField(entity, 3, tu)

	var feed []byte
	feed = appendBytesField(feed, 2, entity)

	got, err := DecodeFeedMessage(feed)
	if err != nil {
		t.Fatalf("DecodeFeedMessage failed: %v", err)
	}
	gotTU := got.Entities[0].TripUpdate
	if gotTU == nil || gotTU.Delay == nil || *gotTU.Delay != -120 {
		t.Fatalf("expected trip delay -120, got %+v", gotTU)
	}
	if len(gotTU.StopTimeUpdates) != 1 {
		t.Fatalf("expected 1 stop time update, got %d", len(gotTU.StopTimeUpdates))
	}
	st := gotTU.StopTimeUpdates[0]
	if st.StopSequence != 4 || st.Departure == nil || st.Departure.Delay == nil || *st.Departure.Delay != -120 {
		t.Fatalf("unexpected stop time update: %+v", st)
	}
	if st.Departure.Time == nil || *st.Departure.Time != 1700000500 {
		t.Fatalf("unexpected departure time: %+v", st.Departure)
	}
}

func TestDecodeAlertTranslations(t *testing.T) {
	var trPL []byte
	trPL = appendStringField(trPL, 1, "Zmiana trasy")
	trPL = appendStringField(trPL, 2, "pl")

	var trEN []byte
	trEN = appendStringField(trEN, 1, "Route detour")
	trEN = appendStringField(trEN, 2, "en")

	var headerTS []byte
	headerTS = appendBytesField(headerTS, 1, trPL)
	headerTS = appendBytesField(headerTS, 1, trEN)

	var period []byte
	period = appendVarintField(period, 1, 100)
	period = appendVarintField(period, 2, 200)

	var sel []byte
	sel = appendStringField(sel, 2, "route_18")

	var alert []byte
	alert = appendBytesField(alert, 1, period)
	alert = appendBytesField(alert, 5, sel)
	alert = appendBytesField(alert, 10, headerTS)

	var entity []byte
	entity = appendStringField(entity, 1, "alert_1")
	entity = appendBytesField(entity, 5, alert)

	var feed []byte
	feed = appendBytesField(feed, 2, entity)

	got, err := DecodeFeedMessage(feed)
	if err != nil {
		t.Fatalf("DecodeFeedMessage failed: %v", err)
	}
	al := got.Entities[0].Alert
	if al == nil {
		t.Fatal("expected alert")
	}
	if al.HeaderText.Text("pl") != "Zmiana trasy" {
		t.Fatalf("unexpected PL text: %q", al.HeaderText.Text("pl"))
	}
	if al.HeaderText.Text("en") != "Route detour" {
		t.Fatalf("unexpected EN text: %q", al.HeaderText.Text("en"))
	}
	if al.HeaderText.Text("fr") != "Zmiana trasy" {
		t.Fatalf("expected fallback to first translation, got %q", al.HeaderText.Text("fr"))
	}
	if len(al.InformedEntities) != 1 || al.InformedEntities[0].RouteID != "route_18" {
		t.Fatalf("unexpected informed entities: %+v", al.InformedEntities)
	}
}

func TestDecodeFeedMessageTrailingGarbage(t *testing.T) {
	var header []byte
	header = appendStringField(header, 1, "2.0")
	header = appendVarintField(header, 3, 1700000000)

	var trPL []byte
	trPL = appendStringField(trPL, 1, "Awaria")
	trPL = appendStringField(trPL, 2, "pl")
	var alert []byte
	alert = appendBytesField(alert, 10, appendBytesField(nil, 1, trPL))
	var ent []byte
	ent = appendStringField(ent, 1, "a1")
	ent = appendBytesField(ent, 5, alert)

	base := appendBytesField(nil, 1, header)
	base = appendBytesField(base, 2, ent)

	for _, tc := range []struct {
		name string
		tail []byte
	}{
		{"stale ASCII text", []byte("nie, awaria. Linie 5,10,15 kierowane")},
		{"zero bytes", []byte{0x00, 0x00, 0x00}},
		{"invalid wire type", []byte{0x06, 0xFF, 0xFF}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			payload := append(append([]byte(nil), base...), tc.tail...)
			msg, err := DecodeFeedMessage(payload)
			if err != nil {
				t.Fatalf("expected graceful stop on trailing garbage (%s), got err: %v", tc.name, err)
			}
			if msg.Header.Version != "2.0" || len(msg.Entities) != 1 || msg.Entities[0].Alert == nil {
				t.Fatalf("unexpected decoded message: %+v", msg)
			}
			if msg.Entities[0].Alert.HeaderText.Text("pl") != "Awaria" {
				t.Fatalf("unexpected alert text: %+v", msg.Entities[0].Alert.HeaderText)
			}
		})
	}
}

func TestDecodeErrors(t *testing.T) {
	cases := []struct {
		name string
		data []byte
	}{
		{"zero field number", []byte{0x00}},
		{"truncated bytes", appendTag(nil, 1, wireBytes)},
		{"length overrun", append(appendTag(nil, 1, wireBytes), 10, 'a')},
		{"unsupported wire type", appendTag(nil, 1, 3)},
		{"truncated float32", appendTag(nil, 1, wire32Bit)},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if _, err := DecodeFeedMessage(tc.data); err == nil {
				t.Fatalf("expected error for %s", tc.name)
			}
		})
	}
}
