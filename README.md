# Krakow Transport

A lightweight, minimal, open-source Progressive Web App (PWA) for following Kraków's trams and buses in real time — built in Go and vanilla HTML/CSS/JS with **zero Google dependencies**.

## Features

- **Browse-first minimalist UI** — opens straight to a clean line browser with smart search (exact line number first) and `All / Trams / Buses / Night` filters; no map loads by default.
- **Card-based line details** — separate clear cards for **Route & Stop controls** (direction toggle, stop selector, and **Live map** button), **Service alerts**, **Incoming trams/buses** (countdown, time, and live delay, auto-refreshing every 30s), and **Regular schedule** (`Weekday / Saturday / Sunday`).
- **On-demand focused live map** — lazily loads vendored MapLibre GL JS only when opened, showing just the selected line and direction with Kraków-branded upright tram/bus icons and heading chevrons.
- **Privacy-first location** — never requests browser location on load; offers an explicit **Locate me** button.
- **Zero-Google & self-contained** — vendored MapLibre GL JS, OpenFreeMap vector tiles (`positron` light / `dark` dark), system fonts, zero-dependency pure-Go protobuf decoder, and a `FROM scratch` Docker image.
- **Installable PWA** — works as a standalone app with cached app shell and offline banner.
- **Bilingual & themed** — EN/PL toggle (auto-detects browser language) and automatic Light/Dark theme with manual override.

## Local Development

```powershell
# Run directly (syncs ZTP GTFS ZIPs into ./data/krakow.db on startup)
go run ./cmd/krakow-transport

# Build static binary
go build -o bin/krakow-transport ./cmd/krakow-transport

# Run tests & vet
go test -v ./...
go vet ./...
```

Open `http://localhost:8080`. Initial static schedule sync takes a few seconds on first boot; subsequent boots reuse the cached SQLite database and check ZTP conditionally via `ETag` / `Last-Modified`.

## Docker & Caddy Deployment (VPS)

```bash
cp .env.example .env
docker compose up -d --build
```

Attach your Caddy reverse proxy container to the same Docker network (or point Caddy at `app:8080`) using [Caddyfile.example](Caddyfile.example). Notice `flush_interval -1` is set so SSE streams reach browsers without buffering.

### Environment Variables

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `8080` | HTTP listening port |
| `DB_PATH` | `./data/krakow.db` (`/data/krakow.db` in Docker) | SQLite database file path |
| `ZTP_BASE_URL` | `https://gtfs.ztp.krakow.pl` | Base URL for ZTP GTFS ZIP & GTFS-RT `.pb` feeds |
| `RT_POLL_INTERVAL` | `15s` | Polling interval for real-time feeds |
| `GTFS_SYNC_INTERVAL` | `6h` | Conditional sync interval for static GTFS ZIPs |
| `VEHICLE_TTL` | `90s` | Retention TTL for last-known vehicle positions |

## Architecture

- `cmd/krakow-transport/` — entrypoint with bundled `time/tzdata` (`Europe/Warsaw`) and graceful shutdown
- `internal/gtfsrt/` — zero-dependency pure-Go protobuf wire decoder for GTFS-RT v2
- `internal/db/` — repository interface (`Store`) + pure-Go SQLite (`modernc.org/sqlite`) in WAL mode
- `internal/gtfs/` — streaming ZIP parser & periodic `ETag`/`Last-Modified` syncer across feeds `T`, `A`, `M`
- `internal/realtime/` — concurrent 9-feed poller, `trip_id` → `route_id` fallback enrichment, 90s TTL cache, and SSE hub
- `internal/handler/` — Go `net/http` API routes, SSE stream (gzip bypassed), and embedded static asset server
- `web/static/` — vanilla HTML/CSS/ES Modules PWA + vendored MapLibre GL JS

## Data & License

- **Source Code:** [MIT License](LICENSE)
- **Transit Data:** [Zarząd Transportu Publicznego w Krakowie (ZTP)](https://gtfs.ztp.krakow.pl/), licensed under **CC BY 4.0**
- **Map Data & Tiles:** [OpenStreetMap](https://www.openstreetmap.org/copyright) (ODbL) via [OpenFreeMap](https://openfreemap.org/)
- **Map Renderer:** [MapLibre GL JS](https://maplibre.org/) (BSD-3-Clause, vendored in `web/static/vendor/maplibre/`)
