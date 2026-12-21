// One hourly refresh: fetch GeoSphere, rank every resort, persist a run + its rankings.
// Called from main.pb.js (cron + manual route). $app is passed in, never read as a global,
// so the module can be smoke-tested outside PocketBase.
// Decisions implemented here: D2 (windows), D4 (dedupe by reference_time), D6 (degrade loudly).

const NWP = 'nwp-v2-1h-1km';
const ENSEMBLE = 'ensemble-v2-1h-1km';
const NWP_PARAMS = ['sf', 'snowlmt', '2t', '10fg'];
const ENSEMBLE_PARAMS = ['sf_p10', 'sf_p50', 'sf_p90'];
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

/** Newest successful run, used for D4 dedupe. Returns null when there is none. */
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

/**
 * @param {object} app  PocketBase app instance ($app)
 * @param {{trigger?: string, http?: object, log?: Function, force?: boolean}} opts
 */
function run(app, opts) {
  const geosphere = require(`${__hooks}/lib/geosphere.js`);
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
  const points = [];
  for (let i = 0; i < resorts.length; i++) points.push({ lat: resorts[i].lat, lon: resorts[i].lon });

  const nwp = geosphere.fetchTimeseries(http, {
    resourceId: NWP,
    mode: 'forecast',
    parameters: NWP_PARAMS,
    points: points,
  }, { log: log });

  if (!nwp.referenceTime) throw new Error('forecast payload carried no reference_time');

  if (!options.force && previous && previous.getString('reference_time') === nwp.referenceTime) {
    log('skipped: run ' + nwp.referenceTime + ' already stored');
    saveRun(app, {
      triggered_by: options.trigger || 'cron',
      started_at: startedAt,
      finished_at: nowIso(),
      reference_time: nwp.referenceTime,
      status: 'skipped',
      resorts_total: resorts.length,
      resorts_ranked: 0,
      errors: [{ code: 'duplicate', message: 'newest stored run already covers this reference_time' }],
    });
    return { status: 'skipped', referenceTime: nwp.referenceTime };
  }

  // Ensemble is optional: a missing or failed ensemble run must not block the list (D6).
  let ensemble = null;
  let ensembleReferenceTime = null;
  let ensembleErrors = [];
  try {
    const res = geosphere.fetchTimeseries(http, {
      resourceId: ENSEMBLE,
      mode: 'forecast',
      parameters: ENSEMBLE_PARAMS,
      points: points,
    }, { log: log });
    ensemble = geosphere.indexByCoord(res.series);
    ensembleReferenceTime = res.referenceTime;
    ensembleErrors = res.errors;
    if (ensembleErrors.length) log('ensemble partially unavailable: ' + ensembleErrors.length + ' chunk(s)');
  } catch (e) {
    ensembleErrors = [{ code: 'ensemble_failed', message: String(e && e.message ? e.message : e) }];
    log('ensemble unavailable: ' + ensembleErrors[0].message);
  }

  const deterministic = geosphere.indexByCoord(nwp.series);
  const now = nowIso();
  const entries = [];
  const failures = [];

  for (let i = 0; i < resorts.length; i++) {
    const resort = resorts[i];
    const base = deterministic[coordKey({ lat: resort.lat, lon: resort.lon })];
    if (!base) {
      failures.push({ resort: resort.slug, code: 'no_series', message: 'no grid point returned' });
      continue;
    }
    const ens = ensemble ? ensemble[coordKey({ lat: resort.lat, lon: resort.lon })] : null;
    try {
      entries.push({
        resort: resort,
        ranked: ranking.rankResort({
          resort: resort,
          forecast: base,
          ensemble: ens ? { params: ens.params } : null,
          nowIso: now,
          referenceTime: nwp.referenceTime,
        }),
      });
    } catch (e) {
      failures.push({ resort: resort.slug, code: 'rank_failed', message: String(e && e.message ? e.message : e) });
    }
  }

  entries.sort(function (a, b) { return b.ranked.score - a.ranked.score; });
  const rows = [];
  for (let i = 0; i < entries.length; i++) rows.push(entries[i].ranked);

  const errorList = [];
  for (let i = 0; i < nwp.errors.length; i++) errorList.push({ source: NWP, code: nwp.errors[i].code, message: nwp.errors[i].message });
  for (let i = 0; i < ensembleErrors.length; i++) errorList.push({ source: ENSEMBLE, code: ensembleErrors[i].code, message: ensembleErrors[i].message });
  for (let i = 0; i < failures.length; i++) errorList.push({ source: 'ranking', code: failures[i].code, message: failures[i].resort + ': ' + failures[i].message });

  const runRecord = saveRun(app, {
    triggered_by: options.trigger || 'cron',
    started_at: startedAt,
    finished_at: nowIso(),
    reference_time: nwp.referenceTime,
    ensemble_reference_time: ensembleReferenceTime,
    status: rows.length ? 'ok' : 'error',
    resorts_total: resorts.length,
    resorts_ranked: rows.length,
    datapoint_count: nwp.datapointCount,
    errors: errorList,
  });

  for (let i = 0; i < entries.length; i++) {
    const row = entries[i].ranked;
    row.position = i + 1;
    row.passes = entries[i].resort.passes;
    saveRanking(app, runRecord.id, entries[i].resort.record, row);
  }

  const pruned = pruneRuns(app);
  log('run ' + nwp.referenceTime + ': ' + rows.length + '/' + resorts.length + ' ranked, ' + errorList.length + ' issue(s), ' + pruned + ' old run(s) pruned');

  return {
    status: rows.length ? 'ok' : 'error',
    runId: runRecord.id,
    referenceTime: nwp.referenceTime,
    ranked: rows.length,
    errors: errorList.length,
    top: rows.length ? { name: rows[0].resortName, score: rows[0].score } : null,
  };
}

module.exports = { run: run, ensureResorts: ensureResorts, coordKey: coordKey, KEEP_RUNS: KEEP_RUNS };
