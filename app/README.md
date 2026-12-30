# Snow Alert — app

One PocketBase binary: a refresh about every 3 h from the Open-Meteo forecast API, SQLite storage, and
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

The cron job is `5 * * * *` (five past every hour), registered in
`pb_hooks/main.pb.js`, visible in Dashboard > Settings > Crons with a manual trigger.

To force a refresh from the shell:

```bash
make refresh                                   # defaults: localhost:8090, admin@example.com / changeme123
make refresh PB_EMAIL=me@x.com PB_PASSWORD=... PB_URL=https://example.com/snow-alert
make refresh FORCE=0                           # keep the 150 min guard, like the cron
```

The same by hand:

```bash
TOKEN=$(curl -s -X POST http://localhost:8090/api/collections/_superusers/auth-with-password \
  -H 'Content-Type: application/json' \
  -d '{"identity":"admin@example.com","password":"changeme123"}' | jq -r .token)

curl -s -X POST http://localhost:8090/api/snow/refresh -H "Authorization: $TOKEN" | jq
```

`GET /api/snow/latest` returns the newest successful run plus its rankings, no auth needed.
A tick is skipped when the last successful run finished less than 150 min ago, so data is
fetched about every 3 h and a failed run is retried on the next tick. Skips do not apply when
`force` is set (the manual route forces by default; `?force=0` keeps the guard).

## Layout

```
pb_migrations/1797292800_init_snow_alert.js   full schema + seed (skipasses, resorts, runs, rankings)
pb_hooks/lib/skipasses.js                     seed pass list + resort membership (13 passes, 105 links)
pb_hooks/main.pb.js                           cronAdd + /api/snow/latest + /api/snow/refresh
pb_hooks/lib/openmeteo.js                     model per country, URL grammar, chunks, ensemble percentiles
pb_hooks/lib/ranking.js                       pure: windows, SLR, snow line, factors, score
pb_hooks/lib/collector.js                     fetch -> rank -> persist -> prune
pb_hooks/lib/resorts.js                       seed catalogue, 161 snowstash rows + 13 Magic Pass rows
pb_public/index.html, app.js                  the list, REST + realtime, no build step
test/                                         node --test, no network
pb_data/                                      SQLite, gitignored
```

`pb_migrations/1797465600_add_wind.js` adds the wind columns (`wind_speed_ms`,
`wind_gust_ms`) to rankings and `1797548400_add_wind_direction.js` adds `wind_dir_deg`
(direction at the windiest hour); the hourly series carries `wind_ms`, `wdir_deg` and
`gust_ms`.

`ranking.js` and `openmeteo.js` are plain CommonJS so that goja (PocketBase) and Node
(bash: `node --test`) can both load them unchanged. Keep them free of `fetch`, async,
optional chaining and `flatMap`.

## What the page shows, and what it does not

Each row carries the four windows, p10/p50/p90 when the ensemble run exists, the snow line
against the resort base, the SLR used for the water-to-snow conversion, the peak 10 m
sustained wind and gust over the next 24 h with a direction arrow, a confidence label,
and badges for the multi-resort ski passes covering it (plus a strong-wind badge when
the wind ratio drops below half). The chart adds a wind strip: an arrow every 6 h,
pointing downwind, length and colour by sustained speed (pale blue calm to purple
storm); the hour tooltip names the direction (e.g. NW 315°). The country and ski pass
dropdowns are multi-select unions (none ticked = all); pass seed and season caveats live
in the comments of `pb_hooks/lib/skipasses.js`. "why this rank" expands the weighted
factors — the score is the sum of what is shown, nothing else. There is no drive-time factor: the old drive-time estimates were
unverified, so they were removed from the ranking, the page and the schema.

Not in v1: observed snowfall, nowcast, snow depth on the ground, avalanche danger, lifts,
webcams. Each needs its own adapter.

## Forecast source

One provider, Open-Meteo (free tier, non-commercial use only), with the national model per
resort country, picked in `MODELS` in `pb_hooks/lib/openmeteo.js`:

- AT `geosphere_seamless` (GeoSphere C-LAEF 1 km, then ECMWF IFS)
- CH, LI `meteoswiss_icon_seamless` (ICON-CH1 1 km, then ICON-CH2 2 km)
- FR `meteofrance_seamless` (AROME, then ARPEGE); no snow line, so it always comes from the fallback
- IT `italia_meteo_arpae_icon_2i` (ICON-2I 2.2 km, 72 h from run start)
- DE and anything else `icon_seamless` (DWD ICON-D2, ICON-EU, ICON)

Every request also asks for `icon_seamless` and fills, hour by hour, any value the national
model leaves null (horizon tail, FR snow line). The per-row count of filled hours is in
`factors.source.filledFromFallback` and under "why this rank". Variables:
`snowfall_water_equivalent` (mm, read as `sf`), `snowfall_height` (`snowlmt`),
`temperature_2m` (`2t`), `wind_speed_10m` (`ws`, sustained wind),
`wind_direction_10m` (`wdir`, degrees the wind blows from), `wind_gusts_10m` (`10fg`),
72 h from the current hour, wind in m/s (`wind_speed_unit=ms`).

Wind is a scoring factor: peak sustained wind and gust over the next 24 h, full credit at
or below 4 / 8 m/s, zero at or above 12 / 20 m/s, the worse of the two wins, weight 15%
(snow24 32%, snow48 25%, snowLine 20%, wind 15%, confidence 8%). Missing wind data is
neutral (ratio 1) and flagged in `factors.missing.wind`, never read as calm.

Spread comes from one ensemble for every country, DWD ICON-D2-EPS (`icon_d2`, 20 members,
about 47 h). p10/p50/p90 are percentiles of each member's accumulated total, stored as
hourly increments, so the 48 h sum is the percentile of the 48 h total.

Run times come from `https://api.open-meteo.com/data/<domain>/static/meta.json`
(`last_run_initialisation_time`), one domain per model (`metaDomain`). Per-row staleness
uses that row's model; `runs.reference_time` is the oldest of them.

Quota: one call = one location with up to 10 variables x models. 7 forecast variables x
2 models = 14, so each forecast location weighs 1.4 calls: a run is ~244 forecast + 696
ensemble = ~940 calls, in 12 requests. 8 runs/day = ~7.5k of the 10k/day free limit;
hourly would blow it, which is why successful runs are spaced 150+ min apart.

Transient failures (HTTP 502/503/504, network) are retried twice per request, after 3 s
and 10 s. Open-Meteo answers 503 "The service is overloaded" when its servers as a whole
are saturated; that is not our quota. If a chunk still fails, its resorts are missing from
the run (one `no_series` line per model in `runs.errors`); if every model fails, the run is
`error`, the page keeps showing the last `ok` run, and the next hourly tick retries. Commercial use needs a paid
plan, and the ensemble API needs the Professional plan.

## Caveats before trusting the order

- The 174-row catalogue in `pb_hooks/lib/resorts.js` is imported from snowstash.com
  (Sanity CMS, docs updated 2026-11-25) and is unreviewed: coordinates and base/peak
  elevations are third-party, `region` is empty (snowstash has no admin region), and
  rows are domains ("Verbier 4 Vallées") rather than villages. Leysin and Les Mosses share
  one 1 km grid point. Fix a row in the dashboard (seed rows are never overwritten); the
  catalogue provenance is in the comments of `pb_hooks/lib/resorts.js`.
- Each country is ranked by a different national model, so cross-border ordering mixes
  models with different biases. Treat it as a hint, not proof.
- `sf` is water equivalent; the SLR is ours (temperature-adjusted around 1.0 cm/mm, always
  displayed), not Open-Meteo's fixed 0.7 used in its `snowfall` (cm) variable.
- Values are interpolated by Open-Meteo to the requested point; `factors.source.gridPoint`
  and `gridElevationM` show what it used.
- A payload shape change or an Open-Meteo error throws for that model only; its resorts
  are missing from the run and `runs.errors` says why.
