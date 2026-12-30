# Snow Alert

Ranks Alpine ski resorts by forecast powder snow and explains every score. One
PocketBase binary: a refresh about every 3 h fetches the Open-Meteo forecast (national model per country), scores each
resort, stores the run in SQLite and serves a static ranked list. No build step, no Node
process, no separate database.

## Layout

```
app/                      the application
  Dockerfile              PocketBase 0.43.3 on Alpine, no app code baked in
  docker-compose.yml      pb service (production) + test service (dev, node --test)
  Makefile                up, down, test, logs, migrate, shell, install
  pb_migrations/          init (skipasses, resorts, runs, rankings + seed data),
                          add_series (hourly chart series), add_wind (wind columns)
  pb_hooks/main.pb.js     cron (5 * * * *) + GET /api/snow/latest + POST /api/snow/refresh
  pb_hooks/lib/           collector, Open-Meteo client, ranking, seed catalogues
  pb_public/              index.html + app.js, mobile-first, no build
  test/                   node --test over the pure modules, offline
  README.md               app details, factors, caveats
  pb_data/                SQLite, gitignored
deploy/
  nginx/snow-alert.conf       reverse proxy under a subpath (/snow-alert/)
  nginx/snow-alert-root.conf  reverse proxy on a whole domain
  systemd/snow-alert.service  no-Docker alternative
  README.md                   install steps, subpath rules, smoke checks
```

## Run locally

```bash
cd app
make test     # node --test in a container, offline
make up       # build + start PocketBase on http://localhost:8090
make install  # create a superuser for the dashboard (edit the credentials first)
```

Open `http://localhost:8090` for the ranked list and `http://localhost:8090/_/` for the
dashboard. First start applies the single migration, which creates `skipasses`, `resorts`,
`runs`, `rankings` and seeds 13 passes + 174 resorts with their pass links.

Trigger a refresh by hand (or wait for the hourly cron):

```bash
cd app && make refresh     # PB_URL, PB_EMAIL, PB_PASSWORD, FORCE=0 override the defaults
```

Or with curl:

```bash
TOKEN=$(curl -s -X POST http://localhost:8090/api/collections/_superusers/auth-with-password \
  -H 'Content-Type: application/json' \
  -d '{"identity":"admin@example.com","password":"changeme123"}' | jq -r .token)

curl -s -X POST http://localhost:8090/api/snow/refresh -H "Authorization: $TOKEN" | jq
```

`POST /api/snow/refresh` takes `?force=0` to keep the 150 min minimum interval (the cron
path). `GET /api/snow/latest` returns the newest successful run plus its rankings, no auth
needed. The cron ticks hourly (`5 * * * *`) but only fetches when the last successful run is 150+
min old: each run costs ~940 weighted Open-Meteo calls (174 resorts x 1.4 forecast +
a 20-member ensemble billed as 4 per resort), paced to stay under 600/min, so ~8
runs/day stay inside the 10k/day free quota, and a failed run is retried the next hour.

## Deploy

Recommended on a VM with Docker and an existing nginx: PocketBase in Compose, host nginx
as the public entry point, TLS with certbot.

```bash
cd app
docker compose up -d --build pb
docker compose exec pb /pb/pocketbase superuser create admin@example.com 'strong-password' \
  --dir=/pb/pb_data
```

Then pick one nginx config from `deploy/nginx/` (whole domain or subpath), point
`server_name` and the certificate paths at your domain, reload nginx, and run
`certbot --nginx -d your.domain`. Step-by-step for the systemd alternative is in
`deploy/README.md`.

Operational rules:
- Publish PocketBase on loopback only (`127.0.0.1:8090:8090` in compose) or block 8090 in
  the firewall; nginx must be the only public entry point. Allow only 22/80/443.
- Run exactly one instance. SQLite is one file and the hourly cron lives inside the
  PocketBase process; two replicas would share and corrupt state.
- `pb_data/` is the only state. Back it up (dashboard backup or stop the container and copy
  the directory); `resorts`, `runs` and `rankings` survive a redeploy.
- Code updates (`pb_hooks/`, `pb_migrations/`, `pb_public/` are bind mounts) need a
  restart, not a rebuild: `docker compose restart pb`.
- The page uses relative URLs, so it works under a subpath such as
  `https://example.com/snow-alert/`. Reach it with the trailing slash; nginx strips the
  prefix and redirects the bare prefix. Restrict `/_/` and `/api/` in nginx if the app is
  public.

## Data and scoring

- Forecast: Open-Meteo API, free tier (non-commercial only). National model per country:
  GeoSphere C-LAEF (AT), MeteoSwiss ICON-CH1/CH2 (CH, LI), Météo-France AROME/ARPEGE (FR),
  ItaliaMeteo ICON-2I (IT), DWD ICON (DE and gap filling). Spread: DWD ICON-D2-EPS for all.
  Data CC BY 4.0 — attribution to Open-Meteo and the national services is shown in the
  page footer. Details in `app/README.md`.
- Scoring: four new-snow windows, temperature-adjusted SLR (about 1.0 cm/mm, always
  displayed), snow line against resort base, wind (peak 24 h sustained wind and gusts:
  calm scores full marks to 4 / 8 m/s sustained / gust, zero from 12 / 20 m/s; its
  direction is drawn as an arrow, not scored),
  confidence label, explainable weighted factors. No black-box score; "why this rank"
  shows the sum. There is no drive-time factor — the old estimates were unverified and
  were removed from the ranking and schema.
- Catalogue: 161 Alpine resorts imported from snowstash.com plus 13 hand-added Magic Pass
  stations. Coordinates and base/peak elevations are unreviewed third-party data; resort
  docs are domains rather than villages and `region` is empty. Fix a row in the dashboard
  (seed rows are never overwritten).
- Ski passes: 13 multi-resort passes, membership from official pass pages for season
  2026/27, tied to the catalogue by slug. Caveats live in `pb_hooks/lib/skipasses.js`.
- Not in v1: observed snowfall, nowcast, snow depth on the ground, avalanche danger,
  lifts, webcams — each needs its own adapter.

## Caveats

- The 174-row catalogue is unreviewed; some domains share one 1 km grid point.
- Each country uses a different national model, so cross-border ordering mixes model
  biases; treat it as a hint, not proof. France has no model snow line; it comes from DWD
  ICON.
- `sf` is water equivalent; conversions depend on the displayed SLR.
- An Open-Meteo error or shape change drops that model's resorts from the run instead of
  ranking zeros — check `runs.errors`.

See `app/README.md` for module-level detail and `deploy/README.md` for server setup.
