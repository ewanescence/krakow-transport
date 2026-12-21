# Project Context — Krakow Transport

## Overview
Minimal, open-source, zero-Google Progressive Web App for real-time tracking of Kraków trams and buses using official ZTP Kraków GTFS Static and GTFS-RT feeds (`CC BY 4.0`).

## Tech Stack
- Backend: Go (single static binary, `CGO_ENABLED=0`, standard `net/http`, `embed.FS`)
- GTFS-RT Decoding: Zero-dependency pure-Go protobuf wire decoder (`internal/gtfsrt`)
- Database: Pure-Go SQLite (`modernc.org/sqlite`) behind repository interface (`internal/db`)
- Frontend: Vanilla HTML / CSS / ES Modules + vendored MapLibre GL JS + OpenFreeMap vector tiles
- Deployment: Multi-stage Docker (`FROM scratch`, non-root `65532:65532`) + Docker Compose + Caddy reverse proxy

## Zero-Google Constraint
- No Google Maps, Google Fonts, Google Analytics, `google.golang.org/*` dependencies, `gcr.io` base images, or external JS CDNs.
- Keep MapLibre GL JS vendored under `web/static/vendor/maplibre/`.

## Directory Layout
- `cmd/krakow-transport/`: entrypoint (`import _ "time/tzdata"` for `Europe/Warsaw` in `scratch`)
- `internal/config/`: environment variable parsing & defaults
- `internal/gtfsrt/`: pure-Go protobuf wire decoder for GTFS-RT v2
- `internal/db/`: `schema.sql`, `Store` interface, SQLite implementation
- `internal/gtfs/`: streaming ZIP parser & periodic `ETag`/`Last-Modified` syncer
- `internal/realtime/`: concurrent 9-feed poller, enrichment, 90s TTL cache, SSE hub
- `internal/handler/`: HTTP API routes, SSE streaming, middleware, static serving
- `web/`: embedded static frontend (`embed.FS`), PWA manifest, service worker, icons, vendored MapLibre

## Commands
- Dev: `go run ./cmd/krakow-transport`
- Build: `go build -o bin/krakow-transport ./cmd/krakow-transport`
- Test: `go test -race -v ./...`
- Format & Vet: `gofmt -w .` and `go vet ./...`
- Docker: `docker compose up --build`

## ZTP Kraków & SQLite Conventions
- ZTP splits data across 3 feeds: `T` (Trams), `A` (MPK Buses), `M` (Mobilis Buses).
- Every static GTFS table is scoped by `feed TEXT NOT NULL` (`T`, `A`, `M`) to avoid ID collisions.
- Each feed import runs in a single atomic transaction guarded by `writeMu` (WAL mode).
- Store `stop_times` arrival/departure as seconds since service-day midnight (supports `>= 24:00:00`).
- Real-time enrichment matches `(feed, trip_id)` first, falling back to `(feed, route_id)`.
- Never commit `.db`, `.db-wal`, `.db-shm`, or `.env` files.

## Git Conventions
- Atomic, logical commits using Conventional Commits (`feat:`, `fix:`, `refactor:`, `chore:`, `docs:`).
- Each commit should compile and pass `go test -race ./...`.
- Never run `git push` or force-push without explicit user confirmation.
