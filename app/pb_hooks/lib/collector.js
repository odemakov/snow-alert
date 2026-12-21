// One refresh: fetch Open-Meteo, rank every resort, persist a run + its rankings.
// Called from main.pb.js (cron + manual route). $app is passed in, never read as a global,
// so the module can be smoke-tested outside PocketBase.
// Decisions implemented here: D2 (windows), D6 (degrade loudly). D4 is now a minimum
// interval since the last *successful* run: Open-Meteo returns no run id, and the free tier
// counts every location, so the guard is what keeps the quota in check.

// Each run costs ~2 calls per resort (forecast + ensemble). The cron ticks hourly, but the
// guard lets a successful run through only every ~3 h: 174 resorts x 8 runs/day is ~2.8k of
// the 10k free daily calls. A failed run (e.g. Open-Meteo overloaded) is retried next tick.
const MIN_INTERVAL_MINUTES = 150;
const KEEP_RUNS = 48;

function nowIso() {
  return new Date().toISOString();
}

function coordKey(point) {
  return point.lat + ',' + point.lon;
}

/** Insert seed resorts that are missing; never overwrite a field edited by hand. */
function ensureResorts(app, seed) {
  const collection = app.findCollectionByNameOrId('resorts');
  let created = 0;
  for (let i = 0; i < seed.length; i++) {
    const r = seed[i];
    let existing = null;
    try {
      existing = app.findFirstRecordByFilter('resorts', 'slug = {:slug}', { slug: r.slug });
    } catch (e) {
      existing = null;
    }
    if (existing) continue;
    const rec = new Record(collection);
    rec.set('slug', r.slug);
    rec.set('name', r.name);
    rec.set('region', r.region);
    rec.set('country', r.country);
    rec.set('lat', r.lat);
    rec.set('lon', r.lon);
    rec.set('base_m', r.baseM);
    rec.set('peak_m', r.peakM);
    rec.set('enabled', true);
    rec.set('notes', r.notes || 'coordinates unverified');
    app.save(rec);
    created++;
  }
  return created;
}

function loadResorts(app) {
  // Pass id -> slug map so ranking rows can carry a stable, filterable pass list.
  const passSlugById = {};
  const passRecords = app.findRecordsByFilter('skipasses', 'enabled = true', 'name', 0, 0);
  for (let i = 0; i < passRecords.length; i++) {
    passSlugById[passRecords[i].id] = passRecords[i].getString('slug');
  }

  const records = app.findRecordsByFilter('resorts', 'enabled = true', 'name', 0, 0);
  const out = [];
  for (let i = 0; i < records.length; i++) {
    const rec = records[i];
    const passIds = rec.get('passes') || [];
    const passes = [];
    for (let j = 0; j < passIds.length; j++) {
      const slug = passSlugById[passIds[j]];
      if (slug) passes.push(slug);
    }
    out.push({
      record: rec,
      id: rec.id,
      slug: rec.getString('slug'),
      name: rec.getString('name'),
      country: rec.getString('country'),
      lat: rec.getFloat('lat'),
      lon: rec.getFloat('lon'),
      baseM: rec.getFloat('base_m'),
      peakM: rec.getFloat('peak_m'),
      passes: passes,
    });
  }
  return out;
}

/** Newest successful run, used for the minimum-interval guard. Returns null when there is none. */
function latestRun(app) {
  const records = app.findRecordsByFilter('runs', 'status = "ok"', '-finished_at', 1, 0);
  return records.length ? records[0] : null;
}

function saveRun(app, fields) {
  const collection = app.findCollectionByNameOrId('runs');
  const rec = new Record(collection);
  const keys = Object.keys(fields);
  for (let i = 0; i < keys.length; i++) rec.set(keys[i], fields[keys[i]]);
  app.save(rec);
  return rec;
}

function pruneRuns(app) {
  const old = app.findRecordsByFilter('runs', 'id != ""', '-finished_at', 0, KEEP_RUNS);
  let removed = 0;
  for (let i = 0; i < old.length; i++) {
    app.delete(old[i]);
    removed++;
  }
  return removed;
}

function saveRanking(app, runId, resortRecord, row) {
  const collection = app.findCollectionByNameOrId('rankings');
  const rec = new Record(collection);
  rec.set('run', runId);
  rec.set('resort', resortRecord.id);
  rec.set('resort_name', row.resortName);
  rec.set('country', resortRecord.getString('country'));
  rec.set('passes', row.passes || []);
  rec.set('position', row.position);
  rec.set('score', row.score);
  rec.set('snow24_cm', row.snow24Cm);
  rec.set('snow48_cm', row.snow48Cm);
  rec.set('snow_full_cm', row.snowFullCm);
  rec.set('p10_cm', row.p10Cm);
  rec.set('p50_cm', row.p50Cm);
  rec.set('p90_cm', row.p90Cm);
  rec.set('snowline_m', row.snowLineM);
  rec.set('slr', row.slr);
  rec.set('confidence', row.confidence);
  rec.set('stale_hours', row.staleHours);
  rec.set('stale', row.stale);
  rec.set('factors', row.factors);
  app.save(rec);
}

function errorMessage(e) {
  return String(e && e.message ? e.message : e);
}

/** Resorts grouped by the Open-Meteo model of their country, in first-seen order. */
function groupByModel(resorts, modelFor) {
  const groups = [];
  const byModel = {};
  for (let i = 0; i < resorts.length; i++) {
    const cfg = modelFor(resorts[i].country);
    if (!byModel[cfg.model]) {
      byModel[cfg.model] = { config: cfg, resorts: [] };
      groups.push(byModel[cfg.model]);
    }
    byModel[cfg.model].resorts.push(resorts[i]);
  }
  return groups;
}

function summariseMissing(model, slugs, total) {
  const shown = slugs.slice(0, 5).join(', ') + (slugs.length > 5 ? ', +' + (slugs.length - 5) + ' more' : '');
  return { source: model, code: 'no_series', message: slugs.length + '/' + total + ' resorts without forecast: ' + shown };
}

/** PocketBase date string ("2026-12-21 14:00:00.000Z") -> minutes since, or null. */
function minutesSince(pbDate, nowMs) {
  const t = new Date(String(pbDate || '').replace(' ', 'T')).getTime();
  if (isNaN(t)) return null;
  return (nowMs - t) / 60000;
}

function oldest(isoList) {
  let out = null;
  for (let i = 0; i < isoList.length; i++) {
    if (isoList[i] && (out === null || isoList[i] < out)) out = isoList[i];
  }
  return out;
}

/**
 * @param {object} app  PocketBase app instance ($app)
 * @param {{trigger?: string, http?: object, log?: Function, force?: boolean}} opts
 */
function run(app, opts) {
  const om = require(`${__hooks}/lib/openmeteo.js`);
  const ranking = require(`${__hooks}/lib/ranking.js`);
  const seed = require(`${__hooks}/lib/resorts.js`).all();

  const options = opts || {};
  const log = options.log || function (msg) { console.log('[snow-alert] ' + msg); };
  const http = options.http || $http;

  const startedAt = nowIso();
  ensureResorts(app, seed);
  const resorts = loadResorts(app);
  if (!resorts.length) throw new Error('no enabled resorts — seed or enable some in the resorts collection');

  const previous = latestRun(app);
  const since = previous ? minutesSince(previous.get('finished_at'), Date.now()) : null;
  if (!options.force && since !== null && since < MIN_INTERVAL_MINUTES) {
    log('skipped: last run ' + Math.round(since) + ' min ago, minimum ' + MIN_INTERVAL_MINUTES);
    saveRun(app, {
      triggered_by: options.trigger || 'cron',
      started_at: startedAt,
      finished_at: nowIso(),
      reference_time: previous.getString('reference_time'),
      status: 'skipped',
      resorts_total: resorts.length,
      resorts_ranked: 0,
      errors: [{ code: 'too_soon', message: 'last ok run ' + Math.round(since) + ' min ago (minimum ' + MIN_INTERVAL_MINUTES + ')' }],
    });
    return { status: 'skipped', minutesSinceLast: Math.round(since) };
  }

  const errorList = [];
  const groups = groupByModel(resorts, om.modelFor);
  // PocketBase JSVM has a global sleep(ms); tests inject their own.
  const pause = options.sleep || (typeof sleep === 'function' ? sleep : null);
  const fetchOpts = { log: log, sleep: pause };

  // Run times: static metadata, free. A miss only blanks the stale flag for that model.
  const initTimes = {};
  const domains = [om.ENSEMBLE.metaDomain];
  for (let g = 0; g < groups.length; g++) domains.push(groups[g].config.metaDomain);
  for (let d = 0; d < domains.length; d++) {
    if (initTimes[domains[d]] !== undefined) continue;
    const meta = om.fetchInitTime(http, domains[d], { log: log, sleep: pause, retryDelaysMs: [2000] });
    initTimes[domains[d]] = meta.initTime;
    if (meta.error) errorList.push({ source: 'meta', code: meta.error.code, message: meta.error.message });
  }

  // Deterministic forecast, one request set per national model. A failed model costs its
  // own resorts, never the whole list (D6).
  const forecast = {};
  let weight = 0;
  let values = 0;
  for (let g = 0; g < groups.length; g++) {
    const cfg = groups[g].config;
    const points = [];
    for (let i = 0; i < groups[g].resorts.length; i++) {
      points.push({ lat: groups[g].resorts[i].lat, lon: groups[g].resorts[i].lon });
    }
    try {
      const res = om.fetchForecast(http, { points: points, model: cfg.model, fallback: om.FALLBACK.model }, fetchOpts);
      const indexed = om.indexByCoord(res.series);
      const keys = Object.keys(indexed);
      for (let k = 0; k < keys.length; k++) forecast[keys[k]] = indexed[keys[k]];
      weight += res.weight;
      values += res.values;
      for (let e = 0; e < res.errors.length; e++) {
        errorList.push({ source: cfg.model, code: res.errors[e].code, message: res.errors[e].message });
      }
    } catch (e) {
      errorList.push({ source: cfg.model, code: e.code || 'forecast_failed', message: errorMessage(e) });
      log(cfg.model + ' failed: ' + errorMessage(e));
    }
  }

  // Ensemble is optional: a missing or failed ensemble must not block the list (D6).
  // Skipped when no forecast came back: nothing to rank, so do not spend 174 calls on it.
  let ensemble = null;
  if (Object.keys(forecast).length) {
    try {
      const all = [];
      for (let i = 0; i < resorts.length; i++) all.push({ lat: resorts[i].lat, lon: resorts[i].lon });
      const res = om.fetchEnsemble(http, { points: all, model: om.ENSEMBLE.model }, fetchOpts);
      ensemble = om.indexByCoord(res.series);
      weight += res.weight;
      for (let e = 0; e < res.errors.length; e++) {
        errorList.push({ source: om.ENSEMBLE.model + ' ensemble', code: res.errors[e].code, message: res.errors[e].message });
      }
    } catch (e) {
      errorList.push({ source: om.ENSEMBLE.model + ' ensemble', code: e.code || 'ensemble_failed', message: errorMessage(e) });
      log('ensemble unavailable: ' + errorMessage(e));
    }
  }

  const now = nowIso();
  const entries = [];
  const usedRunTimes = [];
  for (let g = 0; g < groups.length; g++) {
    const cfg = groups[g].config;
    const referenceTime = initTimes[cfg.metaDomain] || null;
    const missing = [];
    for (let i = 0; i < groups[g].resorts.length; i++) {
      const resort = groups[g].resorts[i];
      const key = coordKey({ lat: resort.lat, lon: resort.lon });
      const base = forecast[key];
      if (!base) {
        missing.push(resort.slug);
        continue;
      }
      const ens = ensemble ? ensemble[key] : null;
      try {
        const ranked = ranking.rankResort({
          resort: resort,
          forecast: base,
          ensemble: ens ? { params: ens.params } : null,
          nowIso: now,
          referenceTime: referenceTime,
        });
        ranked.factors.source = {
          model: cfg.model,
          fallback: om.FALLBACK.model,
          filledFromFallback: base.filledFromFallback,
          gridPoint: base.gridPoint,
          gridElevationM: base.elevationM,
          ensemble: ens ? om.ENSEMBLE.model + ' (' + ens.members + ' members)' : null,
        };
        entries.push({ resort: resort, ranked: ranked });
        if (referenceTime) usedRunTimes.push(referenceTime);
      } catch (e) {
        errorList.push({ source: 'ranking', code: 'rank_failed', message: resort.slug + ': ' + errorMessage(e) });
      }
    }
    // One line per model, not one per resort: the cause is already logged above.
    if (missing.length) errorList.push(summariseMissing(cfg.model, missing, groups[g].resorts.length));
  }

  entries.sort(function (a, b) { return b.ranked.score - a.ranked.score; });

  // Oldest model run behind any row: every row is at least this fresh.
  const referenceTime = oldest(usedRunTimes);
  const runRecord = saveRun(app, {
    triggered_by: options.trigger || 'cron',
    started_at: startedAt,
    finished_at: nowIso(),
    reference_time: referenceTime,
    ensemble_reference_time: ensemble ? initTimes[om.ENSEMBLE.metaDomain] : null,
    status: entries.length ? 'ok' : 'error',
    resorts_total: resorts.length,
    resorts_ranked: entries.length,
    datapoint_count: values,
    errors: errorList,
  });

  for (let i = 0; i < entries.length; i++) {
    const row = entries[i].ranked;
    row.position = i + 1;
    row.passes = entries[i].resort.passes;
    saveRanking(app, runRecord.id, entries[i].resort.record, row);
  }

  const pruned = pruneRuns(app);
  log('run ' + referenceTime + ': ' + entries.length + '/' + resorts.length + ' ranked, ~' + Math.round(weight)
    + ' api calls, ' + errorList.length + ' issue(s), ' + pruned + ' old run(s) pruned');

  return {
    status: entries.length ? 'ok' : 'error',
    runId: runRecord.id,
    referenceTime: referenceTime,
    ranked: entries.length,
    apiCalls: Math.round(weight),
    errors: errorList.length,
    top: entries.length ? { name: entries[0].ranked.resortName, score: entries[0].ranked.score } : null,
  };
}

module.exports = {
  run: run,
  ensureResorts: ensureResorts,
  coordKey: coordKey,
  groupByModel: groupByModel,
  summariseMissing: summariseMissing,
  minutesSince: minutesSince,
  oldest: oldest,
  KEEP_RUNS: KEEP_RUNS,
  MIN_INTERVAL_MINUTES: MIN_INTERVAL_MINUTES,
};
