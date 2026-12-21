// Package gtfsrt implements a zero-dependency pure-Go protobuf wire decoder
// for the subset of GTFS Realtime v2 messages used by Krakow Transport.
package gtfsrt

import (
	"encoding/binary"
	"errors"
	"fmt"
	"math"
)

const (
	wireVarint = 0
	wire64Bit  = 1
	wireBytes  = 2
	wire32Bit  = 5
)

var (
	errTruncated  = errors.New("gtfsrt: truncated protobuf data")
	errBadVarint  = errors.New("gtfsrt: varint overflow")
	errBadWire    = errors.New("gtfsrt: unsupported wire type")
	errBadFieldNo = errors.New("gtfsrt: invalid field number 0")
)

// FeedMessage is the root GTFS Realtime envelope.
type FeedMessage struct {
	Header   FeedHeader
	Entities []FeedEntity
}

// FeedHeader contains feed metadata.
type FeedHeader struct {
	Version        string
	Incrementality uint32
	Timestamp      uint64
}

// FeedEntity represents a single vehicle, trip update, or service alert.
type FeedEntity struct {
	ID         string
	IsDeleted  bool
	TripUpdate *TripUpdate
	Vehicle    *VehiclePosition
	Alert      *Alert
}

// TripUpdate contains real-time delay and arrival/departure updates for a trip.
type TripUpdate struct {
	Trip            TripDescriptor
	StopTimeUpdates []StopTimeUpdate
	Vehicle         VehicleDescriptor
	Timestamp       uint64
	Delay           *int32
}

// StopTimeUpdate describes a predicted arrival/departure at a stop.
type StopTimeUpdate struct {
	StopSequence         uint32
	Arrival              *StopTimeEvent
	Departure            *StopTimeEvent
	StopID               string
	ScheduleRelationship uint32
}

// StopTimeEvent holds delay/time/uncertainty values in seconds.
type StopTimeEvent struct {
	Delay       *int32
	Time        *int64
	Uncertainty *int32
}

// VehiclePosition describes a vehicle's real-time position and trip state.
type VehiclePosition struct {
	Trip                TripDescriptor
	Position            *Position
	CurrentStopSequence uint32
	CurrentStatus       uint32
	Timestamp           uint64
	StopID              string
	Vehicle             VehicleDescriptor
}

// Position holds geographic coordinates and optional motion vectors.
type Position struct {
	Latitude  float32
	Longitude float32
	Bearing   *float32
	Odometer  float64
	Speed     *float32
}

// TripDescriptor identifies a trip or route in static GTFS.
type TripDescriptor struct {
	TripID               string
	StartTime            string
	StartDate            string
	ScheduleRelationship uint32
	RouteID              string
	DirectionID          *uint32
}

// VehicleDescriptor identifies a physical transit vehicle.
type VehicleDescriptor struct {
	ID           string
	Label        string
	LicensePlate string
}

// Alert describes a service disruption or notice.
type Alert struct {
	ActivePeriods    []TimeRange
	InformedEntities []EntitySelector
	Cause            uint32
	Effect           uint32
	URL              TranslatedString
	HeaderText       TranslatedString
	DescriptionText  TranslatedString
}

// TimeRange represents an inclusive unix-timestamp range (0 means unbounded).
type TimeRange struct {
	Start uint64
	End   uint64
}

// EntitySelector targets affected agencies, routes, trips, or stops.
type EntitySelector struct {
	AgencyID    string
	RouteID     string
	RouteType   *int32
	Trip        *TripDescriptor
	StopID      string
	DirectionID *uint32
}

// TranslatedString holds localized text entries.
type TranslatedString struct {
	Translations []Translation
}

// Translation is a single language-tagged text entry.
type Translation struct {
	Text     string
	Language string
}

// Text returns the translation matching preferredLang, falling back to the
// first non-empty translation if no exact match is present.
func (ts TranslatedString) Text(preferredLang string) string {
	var fallback string
	for _, tr := range ts.Translations {
		if tr.Text == "" {
			continue
		}
		if fallback == "" {
			fallback = tr.Text
		}
		if preferredLang != "" && len(tr.Language) >= len(preferredLang) &&
			equalFoldASCII(tr.Language[:len(preferredLang)], preferredLang) {
			return tr.Text
		}
	}
	return fallback
}

func equalFoldASCII(a, b string) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range len(a) {
		ca, cb := a[i], b[i]
		if ca >= 'A' && ca <= 'Z' {
			ca += 'a' - 'A'
		}
		if cb >= 'A' && cb <= 'Z' {
			cb += 'a' - 'A'
		}
		if ca != cb {
			return false
		}
	}
	return true
}

// DecodeFeedMessage decodes a serialized GTFS-RT FeedMessage protobuf payload.
// It tolerates non-truncated trailing bytes after a valid header or entity
// (observed on ZTP Kraków tram feeds when a shorter update overwrites an older file).
func DecodeFeedMessage(data []byte) (FeedMessage, error) {
	var msg FeedMessage
	r := reader{b: data}
	hasValid := false
	for !r.done() {
		fieldNo, wire, err := r.tag()
		if err != nil {
			if hasValid {
				return msg, nil
			}
			return msg, err
		}
		switch fieldNo {
		case 1:
			if wire != wireBytes {
				if hasValid {
					return msg, nil
				}
				return msg, fmt.Errorf("gtfsrt: header expected bytes wire type, got %d", wire)
			}
			sub, err := r.bytes()
			if err != nil {
				if hasValid {
					return msg, nil
				}
				return msg, err
			}
			h, err := decodeHeader(sub)
			if err != nil {
				if hasValid {
					return msg, nil
				}
				return msg, err
			}
			msg.Header = h
			if h.Version != "" {
				hasValid = true
			}
		case 2:
			if wire != wireBytes {
				if hasValid {
					return msg, nil
				}
				return msg, fmt.Errorf("gtfsrt: entity expected bytes wire type, got %d", wire)
			}
			sub, err := r.bytes()
			if err != nil {
				if hasValid {
					return msg, nil
				}
				return msg, err
			}
			e, err := decodeEntity(sub)
			if err != nil {
				if hasValid {
					return msg, nil
				}
				return msg, err
			}
			if hasValid && e.ID == "" && e.Vehicle == nil && e.TripUpdate == nil && e.Alert == nil {
				return msg, nil
			}
			msg.Entities = append(msg.Entities, e)
			hasValid = true
		default:
			if hasValid && fieldNo < 1000 {
				return msg, nil
			}
			if err := r.skip(wire); err != nil {
				if hasValid {
					return msg, nil
				}
				return msg, err
			}
		}
	}
	return msg, nil
}

func decodeHeader(data []byte) (FeedHeader, error) {
	var h FeedHeader
	r := reader{b: data}
	for !r.done() {
		fieldNo, wire, err := r.tag()
		if err != nil {
			return h, err
		}
		switch fieldNo {
		case 1:
			if wire != wireBytes {
				return h, errBadWire
			}
			s, err := r.string()
			if err != nil {
				return h, err
			}
			h.Version = s
		case 2:
			if wire != wireVarint {
				return h, errBadWire
			}
			v, err := r.varint()
			if err != nil {
				return h, err
			}
			h.Incrementality = uint32(v)
		case 3:
			if wire != wireVarint {
				return h, errBadWire
			}
			v, err := r.varint()
			if err != nil {
				return h, err
			}
			h.Timestamp = v
		default:
			if err := r.skip(wire); err != nil {
				return h, err
			}
		}
	}
	return h, nil
}

func decodeEntity(data []byte) (FeedEntity, error) {
	var e FeedEntity
	r := reader{b: data}
	for !r.done() {
		fieldNo, wire, err := r.tag()
		if err != nil {
			return e, err
		}
		switch fieldNo {
		case 1:
			if wire != wireBytes {
				return e, errBadWire
			}
			s, err := r.string()
			if err != nil {
				return e, err
			}
			e.ID = s
		case 2:
			if wire != wireVarint {
				return e, errBadWire
			}
			v, err := r.varint()
			if err != nil {
				return e, err
			}
			e.IsDeleted = v != 0
		case 3:
			if wire != wireBytes {
				return e, errBadWire
			}
			sub, err := r.bytes()
			if err != nil {
				return e, err
			}
			tu, err := decodeTripUpdate(sub)
			if err != nil {
				return e, err
			}
			e.TripUpdate = &tu
		case 4:
			if wire != wireBytes {
				return e, errBadWire
			}
			sub, err := r.bytes()
			if err != nil {
				return e, err
			}
			vp, err := decodeVehiclePosition(sub)
			if err != nil {
				return e, err
			}
			e.Vehicle = &vp
		case 5:
			if wire != wireBytes {
				return e, errBadWire
			}
			sub, err := r.bytes()
			if err != nil {
				return e, err
			}
			al, err := decodeAlert(sub)
			if err != nil {
				return e, err
			}
			e.Alert = &al
		default:
			if err := r.skip(wire); err != nil {
				return e, err
			}
		}
	}
	return e, nil
}

func decodeTripUpdate(data []byte) (TripUpdate, error) {
	var tu TripUpdate
	r := reader{b: data}
	for !r.done() {
		fieldNo, wire, err := r.tag()
		if err != nil {
			return tu, err
		}
		switch fieldNo {
		case 1:
			if wire != wireBytes {
				return tu, errBadWire
			}
			sub, err := r.bytes()
			if err != nil {
				return tu, err
			}
			td, err := decodeTripDescriptor(sub)
			if err != nil {
				return tu, err
			}
			tu.Trip = td
		case 2:
			if wire != wireBytes {
				return tu, errBadWire
			}
			sub, err := r.bytes()
			if err != nil {
				return tu, err
			}
			stu, err := decodeStopTimeUpdate(sub)
			if err != nil {
				return tu, err
			}
			tu.StopTimeUpdates = append(tu.StopTimeUpdates, stu)
		case 3:
			if wire != wireBytes {
				return tu, errBadWire
			}
			sub, err := r.bytes()
			if err != nil {
				return tu, err
			}
			vd, err := decodeVehicleDescriptor(sub)
			if err != nil {
				return tu, err
			}
			tu.Vehicle = vd
		case 4:
			if wire != wireVarint {
				return tu, errBadWire
			}
			v, err := r.varint()
			if err != nil {
				return tu, err
			}
			tu.Timestamp = v
		case 5:
			if wire != wireVarint {
				return tu, errBadWire
			}
			v, err := r.varint()
			if err != nil {
				return tu, err
			}
			d := int32(uint32(v))
			tu.Delay = &d
		default:
			if err := r.skip(wire); err != nil {
				return tu, err
			}
		}
	}
	return tu, nil
}

func decodeStopTimeUpdate(data []byte) (StopTimeUpdate, error) {
	var stu StopTimeUpdate
	r := reader{b: data}
	for !r.done() {
		fieldNo, wire, err := r.tag()
		if err != nil {
			return stu, err
		}
		switch fieldNo {
		case 1:
			if wire != wireVarint {
				return stu, errBadWire
			}
			v, err := r.varint()
			if err != nil {
				return stu, err
			}
			stu.StopSequence = uint32(v)
		case 2:
			if wire != wireBytes {
				return stu, errBadWire
			}
			sub, err := r.bytes()
			if err != nil {
				return stu, err
			}
			ev, err := decodeStopTimeEvent(sub)
			if err != nil {
				return stu, err
			}
			stu.Arrival = &ev
		case 3:
			if wire != wireBytes {
				return stu, errBadWire
			}
			sub, err := r.bytes()
			if err != nil {
				return stu, err
			}
			ev, err := decodeStopTimeEvent(sub)
			if err != nil {
				return stu, err
			}
			stu.Departure = &ev
		case 4:
			if wire != wireBytes {
				return stu, errBadWire
			}
			s, err := r.string()
			if err != nil {
				return stu, err
			}
			stu.StopID = s
		case 5:
			if wire != wireVarint {
				return stu, errBadWire
			}
			v, err := r.varint()
			if err != nil {
				return stu, err
			}
			stu.ScheduleRelationship = uint32(v)
		default:
			if err := r.skip(wire); err != nil {
				return stu, err
			}
		}
	}
	return stu, nil
}

func decodeStopTimeEvent(data []byte) (StopTimeEvent, error) {
	var ev StopTimeEvent
	r := reader{b: data}
	for !r.done() {
		fieldNo, wire, err := r.tag()
		if err != nil {
			return ev, err
		}
		switch fieldNo {
		case 1:
			if wire != wireVarint {
				return ev, errBadWire
			}
			v, err := r.varint()
			if err != nil {
				return ev, err
			}
			d := int32(uint32(v))
			ev.Delay = &d
		case 2:
			if wire != wireVarint {
				return ev, errBadWire
			}
			v, err := r.varint()
			if err != nil {
				return ev, err
			}
			t := int64(v)
			ev.Time = &t
		case 3:
			if wire != wireVarint {
				return ev, errBadWire
			}
			v, err := r.varint()
			if err != nil {
				return ev, err
			}
			u := int32(uint32(v))
			ev.Uncertainty = &u
		default:
			if err := r.skip(wire); err != nil {
				return ev, err
			}
		}
	}
	return ev, nil
}

func decodeVehiclePosition(data []byte) (VehiclePosition, error) {
	var vp VehiclePosition
	r := reader{b: data}
	for !r.done() {
		fieldNo, wire, err := r.tag()
		if err != nil {
			return vp, err
		}
		switch fieldNo {
		case 1:
			if wire != wireBytes {
				return vp, errBadWire
			}
			sub, err := r.bytes()
			if err != nil {
				return vp, err
			}
			td, err := decodeTripDescriptor(sub)
			if err != nil {
				return vp, err
			}
			vp.Trip = td
		case 2:
			if wire != wireBytes {
				return vp, errBadWire
			}
			sub, err := r.bytes()
			if err != nil {
				return vp, err
			}
			pos, err := decodePosition(sub)
			if err != nil {
				return vp, err
			}
			vp.Position = &pos
		case 3:
			if wire != wireVarint {
				return vp, errBadWire
			}
			v, err := r.varint()
			if err != nil {
				return vp, err
			}
			vp.CurrentStopSequence = uint32(v)
		case 4:
			if wire != wireVarint {
				return vp, errBadWire
			}
			v, err := r.varint()
			if err != nil {
				return vp, err
			}
			vp.CurrentStatus = uint32(v)
		case 5:
			if wire != wireVarint {
				return vp, errBadWire
			}
			v, err := r.varint()
			if err != nil {
				return vp, err
			}
			vp.Timestamp = v
		case 7:
			if wire != wireBytes {
				return vp, errBadWire
			}
			s, err := r.string()
			if err != nil {
				return vp, err
			}
			vp.StopID = s
		case 8:
			if wire != wireBytes {
				return vp, errBadWire
			}
			sub, err := r.bytes()
			if err != nil {
				return vp, err
			}
			vd, err := decodeVehicleDescriptor(sub)
			if err != nil {
				return vp, err
			}
			vp.Vehicle = vd
		default:
			if err := r.skip(wire); err != nil {
				return vp, err
			}
		}
	}
	return vp, nil
}

func decodePosition(data []byte) (Position, error) {
	var p Position
	r := reader{b: data}
	for !r.done() {
		fieldNo, wire, err := r.tag()
		if err != nil {
			return p, err
		}
		switch fieldNo {
		case 1:
			if wire != wire32Bit {
				return p, errBadWire
			}
			v, err := r.float32()
			if err != nil {
				return p, err
			}
			p.Latitude = v
		case 2:
			if wire != wire32Bit {
				return p, errBadWire
			}
			v, err := r.float32()
			if err != nil {
				return p, err
			}
			p.Longitude = v
		case 3:
			if wire != wire32Bit {
				return p, errBadWire
			}
			v, err := r.float32()
			if err != nil {
				return p, err
			}
			p.Bearing = &v
		case 4:
			if wire != wire64Bit {
				return p, errBadWire
			}
			v, err := r.float64()
			if err != nil {
				return p, err
			}
			p.Odometer = v
		case 5:
			if wire != wire32Bit {
				return p, errBadWire
			}
			v, err := r.float32()
			if err != nil {
				return p, err
			}
			p.Speed = &v
		default:
			if err := r.skip(wire); err != nil {
				return p, err
			}
		}
	}
	return p, nil
}

func decodeTripDescriptor(data []byte) (TripDescriptor, error) {
	var td TripDescriptor
	r := reader{b: data}
	for !r.done() {
		fieldNo, wire, err := r.tag()
		if err != nil {
			return td, err
		}
		switch fieldNo {
		case 1:
			if wire != wireBytes {
				return td, errBadWire
			}
			s, err := r.string()
			if err != nil {
				return td, err
			}
			td.TripID = s
		case 2:
			if wire != wireBytes {
				return td, errBadWire
			}
			s, err := r.string()
			if err != nil {
				return td, err
			}
			td.StartTime = s
		case 3:
			if wire != wireBytes {
				return td, errBadWire
			}
			s, err := r.string()
			if err != nil {
				return td, err
			}
			td.StartDate = s
		case 4:
			if wire != wireVarint {
				return td, errBadWire
			}
			v, err := r.varint()
			if err != nil {
				return td, err
			}
			td.ScheduleRelationship = uint32(v)
		case 5:
			if wire != wireBytes {
				return td, errBadWire
			}
			s, err := r.string()
			if err != nil {
				return td, err
			}
			td.RouteID = s
		case 6:
			if wire != wireVarint {
				return td, errBadWire
			}
			v, err := r.varint()
			if err != nil {
				return td, err
			}
			d := uint32(v)
			td.DirectionID = &d
		default:
			if err := r.skip(wire); err != nil {
				return td, err
			}
		}
	}
	return td, nil
}

func decodeVehicleDescriptor(data []byte) (VehicleDescriptor, error) {
	var vd VehicleDescriptor
	r := reader{b: data}
	for !r.done() {
		fieldNo, wire, err := r.tag()
		if err != nil {
			return vd, err
		}
		switch fieldNo {
		case 1:
			if wire != wireBytes {
				return vd, errBadWire
			}
			s, err := r.string()
			if err != nil {
				return vd, err
			}
			vd.ID = s
		case 2:
			if wire != wireBytes {
				return vd, errBadWire
			}
			s, err := r.string()
			if err != nil {
				return vd, err
			}
			vd.Label = s
		case 3:
			if wire != wireBytes {
				return vd, errBadWire
			}
			s, err := r.string()
			if err != nil {
				return vd, err
			}
			vd.LicensePlate = s
		default:
			if err := r.skip(wire); err != nil {
				return vd, err
			}
		}
	}
	return vd, nil
}

func decodeAlert(data []byte) (Alert, error) {
	var al Alert
	r := reader{b: data}
	for !r.done() {
		fieldNo, wire, err := r.tag()
		if err != nil {
			return al, err
		}
		switch fieldNo {
		case 1:
			if wire != wireBytes {
				return al, errBadWire
			}
			sub, err := r.bytes()
			if err != nil {
				return al, err
			}
			tr, err := decodeTimeRange(sub)
			if err != nil {
				return al, err
			}
			al.ActivePeriods = append(al.ActivePeriods, tr)
		case 5:
			if wire != wireBytes {
				return al, errBadWire
			}
			sub, err := r.bytes()
			if err != nil {
				return al, err
			}
			es, err := decodeEntitySelector(sub)
			if err != nil {
				return al, err
			}
			al.InformedEntities = append(al.InformedEntities, es)
		case 6:
			if wire != wireVarint {
				return al, errBadWire
			}
			v, err := r.varint()
			if err != nil {
				return al, err
			}
			al.Cause = uint32(v)
		case 7:
			if wire != wireVarint {
				return al, errBadWire
			}
			v, err := r.varint()
			if err != nil {
				return al, err
			}
			al.Effect = uint32(v)
		case 8:
			if wire != wireBytes {
				return al, errBadWire
			}
			sub, err := r.bytes()
			if err != nil {
				return al, err
			}
			ts, err := decodeTranslatedString(sub)
			if err != nil {
				return al, err
			}
			al.URL = ts
		case 10:
			if wire != wireBytes {
				return al, errBadWire
			}
			sub, err := r.bytes()
			if err != nil {
				return al, err
			}
			ts, err := decodeTranslatedString(sub)
			if err != nil {
				return al, err
			}
			al.HeaderText = ts
		case 11:
			if wire != wireBytes {
				return al, errBadWire
			}
			sub, err := r.bytes()
			if err != nil {
				return al, err
			}
			ts, err := decodeTranslatedString(sub)
			if err != nil {
				return al, err
			}
			al.DescriptionText = ts
		default:
			if err := r.skip(wire); err != nil {
				return al, err
			}
		}
	}
	return al, nil
}

func decodeTimeRange(data []byte) (TimeRange, error) {
	var tr TimeRange
	r := reader{b: data}
	for !r.done() {
		fieldNo, wire, err := r.tag()
		if err != nil {
			return tr, err
		}
		switch fieldNo {
		case 1:
			if wire != wireVarint {
				return tr, errBadWire
			}
			v, err := r.varint()
			if err != nil {
				return tr, err
			}
			tr.Start = v
		case 2:
			if wire != wireVarint {
				return tr, errBadWire
			}
			v, err := r.varint()
			if err != nil {
				return tr, err
			}
			tr.End = v
		default:
			if err := r.skip(wire); err != nil {
				return tr, err
			}
		}
	}
	return tr, nil
}

func decodeEntitySelector(data []byte) (EntitySelector, error) {
	var es EntitySelector
	r := reader{b: data}
	for !r.done() {
		fieldNo, wire, err := r.tag()
		if err != nil {
			return es, err
		}
		switch fieldNo {
		case 1:
			if wire != wireBytes {
				return es, errBadWire
			}
			s, err := r.string()
			if err != nil {
				return es, err
			}
			es.AgencyID = s
		case 2:
			if wire != wireBytes {
				return es, errBadWire
			}
			s, err := r.string()
			if err != nil {
				return es, err
			}
			es.RouteID = s
		case 3:
			if wire != wireVarint {
				return es, errBadWire
			}
			v, err := r.varint()
			if err != nil {
				return es, err
			}
			rt := int32(uint32(v))
			es.RouteType = &rt
		case 4:
			if wire != wireBytes {
				return es, errBadWire
			}
			sub, err := r.bytes()
			if err != nil {
				return es, err
			}
			td, err := decodeTripDescriptor(sub)
			if err != nil {
				return es, err
			}
			es.Trip = &td
		case 5:
			if wire != wireBytes {
				return es, errBadWire
			}
			s, err := r.string()
			if err != nil {
				return es, err
			}
			es.StopID = s
		case 6:
			if wire != wireVarint {
				return es, errBadWire
			}
			v, err := r.varint()
			if err != nil {
				return es, err
			}
			d := uint32(v)
			es.DirectionID = &d
		default:
			if err := r.skip(wire); err != nil {
				return es, err
			}
		}
	}
	return es, nil
}

func decodeTranslatedString(data []byte) (TranslatedString, error) {
	var ts TranslatedString
	r := reader{b: data}
	for !r.done() {
		fieldNo, wire, err := r.tag()
		if err != nil {
			return ts, err
		}
		if fieldNo == 1 {
			if wire != wireBytes {
				return ts, errBadWire
			}
			sub, err := r.bytes()
			if err != nil {
				return ts, err
			}
			tr, err := decodeTranslation(sub)
			if err != nil {
				return ts, err
			}
			ts.Translations = append(ts.Translations, tr)
		} else {
			if err := r.skip(wire); err != nil {
				return ts, err
			}
		}
	}
	return ts, nil
}

func decodeTranslation(data []byte) (Translation, error) {
	var tr Translation
	r := reader{b: data}
	for !r.done() {
		fieldNo, wire, err := r.tag()
		if err != nil {
			return tr, err
		}
		switch fieldNo {
		case 1:
			if wire != wireBytes {
				return tr, errBadWire
			}
			s, err := r.string()
			if err != nil {
				return tr, err
			}
			tr.Text = s
		case 2:
			if wire != wireBytes {
				return tr, errBadWire
			}
			s, err := r.string()
			if err != nil {
				return tr, err
			}
			tr.Language = s
		default:
			if err := r.skip(wire); err != nil {
				return tr, err
			}
		}
	}
	return tr, nil
}

type reader struct {
	b   []byte
	pos int
}

func (r *reader) done() bool {
	return r.pos >= len(r.b)
}

func (r *reader) varint() (uint64, error) {
	v, n := binary.Uvarint(r.b[r.pos:])
	if n == 0 {
		return 0, errTruncated
	}
	if n < 0 {
		return 0, errBadVarint
	}
	r.pos += n
	return v, nil
}

func (r *reader) tag() (fieldNo uint64, wire uint64, err error) {
	t, err := r.varint()
	if err != nil {
		return 0, 0, err
	}
	fieldNo = t >> 3
	wire = t & 0x7
	if fieldNo == 0 {
		return 0, 0, errBadFieldNo
	}
	return fieldNo, wire, nil
}

func (r *reader) bytes() ([]byte, error) {
	n, err := r.varint()
	if err != nil {
		return nil, err
	}
	rem := uint64(len(r.b) - r.pos)
	if n > rem {
		return nil, errTruncated
	}
	start := r.pos
	r.pos += int(n)
	return r.b[start:r.pos], nil
}

func (r *reader) string() (string, error) {
	b, err := r.bytes()
	if err != nil {
		return "", err
	}
	return string(b), nil
}

func (r *reader) float32() (float32, error) {
	if len(r.b)-r.pos < 4 {
		return 0, errTruncated
	}
	bits := binary.LittleEndian.Uint32(r.b[r.pos : r.pos+4])
	r.pos += 4
	return math.Float32frombits(bits), nil
}

func (r *reader) float64() (float64, error) {
	if len(r.b)-r.pos < 8 {
		return 0, errTruncated
	}
	bits := binary.LittleEndian.Uint64(r.b[r.pos : r.pos+8])
	r.pos += 8
	return math.Float64frombits(bits), nil
}

func (r *reader) skip(wire uint64) error {
	switch wire {
	case wireVarint:
		_, err := r.varint()
		return err
	case wire64Bit:
		if len(r.b)-r.pos < 8 {
			return errTruncated
		}
		r.pos += 8
		return nil
	case wireBytes:
		_, err := r.bytes()
		return err
	case wire32Bit:
		if len(r.b)-r.pos < 4 {
			return errTruncated
		}
		r.pos += 4
		return nil
	default:
		return fmt.Errorf("%w: %d", errBadWire, wire)
	}
}
