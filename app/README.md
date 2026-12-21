# Snow Alert — app

One PocketBase binary: hourly refresh from the GeoSphere Dataset API, SQLite storage, and
a static ranked list. No Node process, no separate scheduler, no separate database.

The schema is one migration (`pb_migrations/1797292800_init_snow_alert.js`): the app was
never deployed, so the development migrations were folded into a single initial state.

## Run it

```bash
cd app
make test          # ranking + adapter tests, node --test in a container, offline
make up            # build + start PocketBase on http://localhost:8090
make install       # create a superuser for the dashboard (edit the credentials first)
```

Open `http://localhost:8090` for the list, `http://localhost:8090/_/` for the dashboard.
First start applies `pb_migrations/`, which creates `skipasses`, `resorts`, `runs`,
`rankings` and seeds the catalogue with its pass links.

## Deploy behind nginx, optionally under a subpath

See `deploy/README.md`, `deploy/nginx/`, `deploy/systemd/`. Docker Compose is the simplest
option when Docker is already on the host (`docker compose up -d --build pb`); the systemd
unit is the no-Docker alternative. The page works under a
subpath such as `https://example.com/snow-alert/` because `pb_public/app.js` uses relative
URLs (`api/collections`, `api/realtime`) and nginx strips the prefix with a trailing slash
on `proxy_pass`. Reach the page with the trailing slash.

## Trigger the refresh

The cron job is `5 * * * *` (five minutes past every hour), registered in
`pb_hooks/main.pb.js`, visible in Dashboard > Settings > Crons with a manual trigger.

To force a refresh from the shell:

```bash
TOKEN=$(curl -s -X POST http://localhost:8090/api/collections/_superusers/auth-with-password \
  -H 'Content-Type: application/json' \
  -d '{"identity":"admin@example.com","password":"changeme123"}' | jq -r .token)

curl -s -X POST http://localhost:8090/api/snow/refresh -H "Authorization: $TOKEN" | jq
```

`GET /api/snow/latest` returns the newest successful run plus its rankings, no auth needed.
Two ticks in three exit early: a new NWP run appears every 3 h, and the collector skips a
`reference_time` it already stored (unless `force` is set).

## Layout

```
pb_migrations/1797292800_init_snow_alert.js   full schema + seed (skipasses, resorts, runs, rankings)
pb_hooks/lib/skipasses.js                     seed pass list + resort membership (13 passes, 105 links)
pb_hooks/main.pb.js                           cronAdd + /api/snow/latest + /api/snow/refresh
pb_hooks/lib/geosphere.js                     URL grammar, chunks, GeoJSON -> series
pb_hooks/lib/ranking.js                       pure: windows, SLR, snow line, factors, score
pb_hooks/lib/collector.js                     fetch -> rank -> persist -> prune
pb_hooks/lib/resorts.js                       seed catalogue, 161 snowstash rows + 13 Magic Pass rows
pb_public/index.html, app.js                  the list, REST + realtime, no build step
test/                                         node --test, no network
pb_data/                                      SQLite, gitignored
```

`ranking.js` and `geosphere.js` are plain CommonJS so that goja (PocketBase) and Node
(bash: `node --test`) can both load them unchanged. Keep them free of `fetch`, async,
optional chaining and `flatMap`.

## What the page shows, and what it does not

Each row carries the four windows, p10/p50/p90 when the ensemble run exists, the snow line
against the resort base, the SLR used for the water-to-snow conversion, a confidence
label, and badges for the multi-resort ski passes covering it. The country and ski pass
dropdowns are multi-select unions (none ticked = all); pass seed and season caveats live
in the comments of `pb_hooks/lib/skipasses.js`. "why this rank" expands the weighted
factors — the score is the sum of what is shown, nothing else. There is no drive-time factor: the old drive-time estimates were
unverified, so they were removed from the ranking, the page and the schema.

Not in v1: observed snowfall since the last run (INCA), nowcast, snow depth on the ground
(SNOWGRID), avalanche danger, lifts, webcams. Each needs its own adapter.

## Caveats before trusting the order

- The 174-row catalogue in `pb_hooks/lib/resorts.js` is imported from snowstash.com
  (Sanity CMS, docs updated 2026-11-25) and is unreviewed: coordinates and base/peak
  elevations are third-party, `region` is empty (snowstash has no admin region), and
  rows are domains ("Verbier 4 Vallées") rather than villages. Leysin and Les Mosses share
  one 1 km grid point. Fix a row in the dashboard (seed rows are never overwritten); the
  catalogue provenance is in the comments of `pb_hooks/lib/resorts.js`.
- GeoSphere NWP v2 is tuned for Austria. Values outside AT are returned but their
  verification quality is unknown, so treat cross-border ordering as a hint, not proof.
- `sf` is water equivalent; the default SLR assumption is temperature-adjusted around
  1.0 cm/mm and always displayed.
- Forecast mode is prerelease. A payload shape change throws instead of silently ranking
  zeros — check the `runs.errors` JSON when a run goes red.
