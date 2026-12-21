CREATE TABLE IF NOT EXISTS feed_meta (
    feed          TEXT PRIMARY KEY,
    etag          TEXT NOT NULL DEFAULT '',
    last_modified TEXT NOT NULL DEFAULT '',
    synced_at     TEXT NOT NULL DEFAULT '',
    route_count   INTEGER NOT NULL DEFAULT 0,
    stop_count    INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS routes (
    feed       TEXT NOT NULL,
    route_id   TEXT NOT NULL,
    short_name TEXT NOT NULL,
    long_name  TEXT NOT NULL DEFAULT '',
    route_type INTEGER NOT NULL,
    mode       TEXT NOT NULL,
    is_night   INTEGER NOT NULL DEFAULT 0,
    operator   TEXT NOT NULL,
    color      TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (feed, route_id)
);

CREATE TABLE IF NOT EXISTS stops (
    feed    TEXT NOT NULL,
    stop_id TEXT NOT NULL,
    code    TEXT NOT NULL DEFAULT '',
    name    TEXT NOT NULL,
    lat     REAL NOT NULL,
    lon     REAL NOT NULL,
    PRIMARY KEY (feed, stop_id)
);

CREATE TABLE IF NOT EXISTS calendar (
    feed       TEXT NOT NULL,
    service_id TEXT NOT NULL,
    monday     INTEGER NOT NULL,
    tuesday    INTEGER NOT NULL,
    wednesday  INTEGER NOT NULL,
    thursday   INTEGER NOT NULL,
    friday     INTEGER NOT NULL,
    saturday   INTEGER NOT NULL,
    sunday     INTEGER NOT NULL,
    start_date TEXT NOT NULL,
    end_date   TEXT NOT NULL,
    PRIMARY KEY (feed, service_id)
);

CREATE TABLE IF NOT EXISTS calendar_dates (
    feed           TEXT NOT NULL,
    service_id     TEXT NOT NULL,
    date           TEXT NOT NULL,
    exception_type INTEGER NOT NULL,
    PRIMARY KEY (feed, service_id, date)
);

CREATE TABLE IF NOT EXISTS shapes (
    feed     TEXT NOT NULL,
    shape_id TEXT NOT NULL,
    seq      INTEGER NOT NULL,
    lat      REAL NOT NULL,
    lon      REAL NOT NULL,
    PRIMARY KEY (feed, shape_id, seq)
);

CREATE TABLE IF NOT EXISTS trips (
    feed         TEXT NOT NULL,
    trip_id      TEXT NOT NULL,
    route_id     TEXT NOT NULL,
    service_id   TEXT NOT NULL,
    direction_id INTEGER NOT NULL DEFAULT 0,
    headsign     TEXT NOT NULL DEFAULT '',
    shape_id     TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (feed, trip_id)
);

CREATE TABLE IF NOT EXISTS stop_times (
    feed          TEXT NOT NULL,
    trip_id       TEXT NOT NULL,
    stop_seq      INTEGER NOT NULL,
    stop_id       TEXT NOT NULL,
    arrival_sec   INTEGER NOT NULL,
    departure_sec INTEGER NOT NULL,
    PRIMARY KEY (feed, trip_id, stop_seq)
);

CREATE INDEX IF NOT EXISTS idx_trips_route ON trips (feed, route_id, direction_id, service_id);
CREATE INDEX IF NOT EXISTS idx_stop_times_stop ON stop_times (feed, stop_id, departure_sec);
CREATE INDEX IF NOT EXISTS idx_calendar_dates_date ON calendar_dates (feed, date);
