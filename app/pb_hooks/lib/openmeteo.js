// Open-Meteo client. Transport is injected: goja has $http.send, node --test has a fake.
// One provider for every country; the model is picked per resort country so each country
// gets its national high-resolution model, with icon_seamless filling hours the national
// model does not cover (horizon end, FR snow line).
// Docs: https://open-meteo.com/en/docs  Free tier: non-commercial, 10k calls/day,
// 5k/h, 600/min. A request is weighted: locations x max(1, variables x models / 10),
// and for ensembles every member counts as one model (ICON-D2-EPS: 2 vars x 20 members
// = 4 calls per location). 7 forecast variables x 2 models = 14, so a forecast location
// weighs 1.4; one run of 174 resorts costs ~244 + 696 = ~940 calls and has to be paced
// across minute windows.
// Licence: data CC BY 4.0, attribution "Open-Meteo.com" plus the national services.
// Keep to syntax goja handles: no fetch, async, optional chaining, flatMap, fromEntries.

const FORECAST_URL = 'https://api.open-meteo.com/v1/forecast';
const ENSEMBLE_URL = 'https://ensemble-api.open-meteo.com/v1/ensemble';
// Static per-domain metadata: last_run_initialisation_time, not counted as API calls.
const META_URL = 'https://api.open-meteo.com/data/';

const FORECAST_HOURS = 72;
const ENSEMBLE_HOURS = 48;
// Locations per request. Smaller chunks bound the blast radius of one failed request and
// keep the URL and response (~4 KB per location) small; quota is per location either way.
const CHUNK_SIZE = 50;
// Ensemble members are charged as models, so a 50-point ensemble chunk weighs 200 calls
// and several of them in a row blow the 600/min free limit. 24 points x 4 = 96 calls.
const ENSEMBLE_CHUNK_SIZE = 24;
// Free-tier minutely quota and the share a single run is allowed to spend in one window.
// The rest is headroom for a shared IP (home/office NAT, cloud egress) and retries.
const MINUTE_LIMIT = 600;
const MINUTE_BUDGET = 450;
const MINUTE_PAUSE_MS = 60000;

// Open-Meteo name -> the parameter name ranking.js reads.
const VARIABLES = {
  snowfall_water_equivalent: 'sf', // mm, frozen precipitation as water; ranking applies SLR
  precipitation: 'rain', // mm total; parseForecast turns it into rain = precipitation - sf
  snowfall_height: 'snowlmt', // m above sea level
  temperature_2m: '2t', // degC
  wind_speed_10m: 'ws', // m/s with wind_speed_unit=ms, sustained wind (snow transport)
  wind_direction_10m: 'wdir', // degrees, direction the wind blows from (meteorological)
  wind_gusts_10m: '10fg', // m/s with wind_speed_unit=ms, gusts (exposure, lift closures)
};
// 7 variables x 2 models = 14: each forecast location weighs 1.4 calls, not 1. The tenth
// variable is free, so each extra variable beyond five costs 20% of the forecast quota.
const ENSEMBLE_VARIABLES = ['snowfall_water_equivalent', 'temperature_2m'];

// Fills null hours of every national model: horizon tails and FR (no snowfall_height).
const FALLBACK = { model: 'icon_seamless', metaDomain: 'dwd_icon_d2_native', credit: 'DWD' };

// metaDomain = the highest-resolution component of the seamless model, used as the
// forecast run time shown in the UI and used for the stale flag.
const MODELS = {
  AT: { model: 'geosphere_seamless', metaDomain: 'geosphere_claef_austria', credit: 'GeoSphere Austria' },
  CH: { model: 'meteoswiss_icon_seamless', metaDomain: 'meteoswiss_icon_ch1', credit: 'MeteoSwiss' },
  LI: { model: 'meteoswiss_icon_seamless', metaDomain: 'meteoswiss_icon_ch1', credit: 'MeteoSwiss' },
  FR: { model: 'meteofrance_seamless', metaDomain: 'meteofrance_arome_france_hd', credit: 'Météo-France' },
  IT: { model: 'italia_meteo_arpae_icon_2i', metaDomain: 'italia_meteo_arpae_icon_2i', credit: 'Agenzia ItaliaMeteo' },
  DE: FALLBACK,
};

// One ensemble for every country so the confidence label means the same thing everywhere.
// ICON-D2-EPS: 2 km, 20 members, 48 h, domain covers the whole Alps.
const ENSEMBLE = { model: 'icon_d2', metaDomain: 'dwd_icon_d2_eps_native', credit: 'DWD' };
// Members per location the ensemble endpoint returns and bills (control + 19 perturbed).
const ENSEMBLE_MEMBERS = 20;

const PERCENTILES = [10, 50, 90];

function modelFor(country) {
  return MODELS[country] || FALLBACK;
}

function trim(s, n) {
  const str = String(s === undefined || s === null ? '' : s);
  return str.length > n ? str.slice(0, n) + '...' : str;
}

function apiError(status, body) {
  const err = new Error('open-meteo http ' + status + ': ' + trim(body, 300));
  err.code = status === 429 ? 'rate_limited' : status === 400 ? 'bad_request' : 'http_error';
  err.status = status;
  return err;
}

/**
 * @param {string} base  FORECAST_URL or ENSEMBLE_URL
 * @param {{points: {lat:number, lon:number}[], hourly: string[], models: string[], hours: number}} req
 */
function buildUrl(base, req) {
  const lats = [];
  const lons = [];
  for (let i = 0; i < req.points.length; i++) {
    lats.push(req.points[i].lat);
    lons.push(req.points[i].lon);
  }
  return base
    + '?latitude=' + lats.join(',')
    + '&longitude=' + lons.join(',')
    + '&hourly=' + req.hourly.join(',')
    + '&models=' + req.models.join(',')
    + '&forecast_hours=' + req.hours
    + '&timezone=UTC&wind_speed_unit=ms';
}

function chunkPoints(points, size) {
  const n = Math.max(1, size || CHUNK_SIZE);
  const chunks = [];
  for (let i = 0; i < points.length; i += n) chunks.push(points.slice(i, i + n));
  return chunks;
}

/**
 * Quota weight of one request, per Open-Meteo's calculateQueryWeight (<= 14 days).
 * `members` > 1 for ensemble models: each member is billed as a separate model.
 */
function callWeight(locations, variables, models, members) {
  const m = members || 1;
  return locations * Math.max(1, (variables * models * m) / 10);
}

/** Open-Meteo answers one object for one location and an array for several. */
function asLocations(payload, expected) {
  if (!payload) throw new Error('unexpected payload: empty body');
  if (payload.error) throw new Error('open-meteo error: ' + trim(payload.reason, 300));
  const list = Array.isArray(payload) ? payload : [payload];
  if (list.length !== expected) {
    throw new Error('unexpected payload: ' + list.length + ' locations for ' + expected + ' requested');
  }
  for (let i = 0; i < list.length; i++) {
    if (!list[i] || !list[i].hourly || !list[i].hourly.time) {
      throw new Error('unexpected payload: location ' + i + ' has no hourly.time');
    }
  }
  return list;
}

/** "2026-12-21T14:00" in UTC -> "2026-12-21T14:00:00Z". */
function isoUtc(t) {
  return String(t).length === 16 ? t + ':00Z' : String(t);
}

function isoTimes(times) {
  const out = [];
  for (let i = 0; i < times.length; i++) out.push(isoUtc(times[i]));
  return out;
}

/** With several models the keys carry a `_<model>` suffix; with one they do not. */
function column(hourly, variable, model, modelCount) {
  if (modelCount > 1) return hourly[variable + '_' + model] || null;
  return hourly[variable] || hourly[variable + '_' + model] || null;
}

/**
 * Per hour: national model first, fallback where it is null.
 * `flags[i]` is 1 when hour i came from the fallback model, so the chart can draw those
 * bars differently instead of only showing a total count.
 * @returns {{values: (number|null)[], filled: number, flags: number[]}}
 */
function fillNulls(primary, fallback, length) {
  const values = [];
  const flags = [];
  let filled = 0;
  for (let i = 0; i < length; i++) {
    const a = primary ? primary[i] : null;
    if (a !== null && a !== undefined) {
      values.push(a);
      flags.push(0);
      continue;
    }
    const b = fallback ? fallback[i] : null;
    if (b !== null && b !== undefined) {
      values.push(b);
      flags.push(1);
      filled++;
    } else {
      values.push(null);
      flags.push(0);
    }
  }
  return { values: values, filled: filled, flags: flags };
}

/**
 * Liquid rain per hour: total precipitation minus its frozen part. Open-Meteo never
 * reported more snowfall water equivalent than precipitation, but clamp at 0 anyway.
 * Unknown (null) whenever either input is unknown: a missing sf would otherwise turn the
 * whole precipitation into rain.
 */
function deriveRain(precipitation, sf, length) {
  const out = [];
  for (let i = 0; i < length; i++) {
    const p = precipitation ? precipitation[i] : null;
    const s = sf ? sf[i] : null;
    if (p === null || p === undefined || s === null || s === undefined) {
      out.push(null);
      continue;
    }
    out.push(Math.max(0, Math.round((p - s) * 1000) / 1000));
  }
  return out;
}

/**
 * One series per requested point, in request order.
 * @param {object|object[]} payload
 * @param {{lat:number, lon:number}[]} points
 * @param {string[]} models  [national] or [national, fallback]
 */
function parseForecast(payload, points, models) {
  const list = asLocations(payload, points.length);
  const names = Object.keys(VARIABLES);
  const series = [];
  for (let i = 0; i < list.length; i++) {
    const loc = list[i];
    const hourly = loc.hourly;
    const length = hourly.time.length;
    const params = {};
    const filled = {};
    const flags = {};
    for (let j = 0; j < names.length; j++) {
      const primary = column(hourly, names[j], models[0], models.length);
      const fallback = models.length > 1 ? column(hourly, names[j], models[1], models.length) : null;
      const merged = fillNulls(primary, fallback, length);
      params[VARIABLES[names[j]]] = merged.values;
      filled[VARIABLES[names[j]]] = merged.filled;
      flags[VARIABLES[names[j]]] = merged.flags;
    }
    // `rain` arrives as total precipitation; it only becomes rain once sf is subtracted.
    params.rain = deriveRain(params.rain, params.sf, length);
    series.push({
      // requested vs returned grid point, so a wrong catalogue coordinate is visible
      requested: points[i],
      gridPoint: { lat: loc.latitude, lon: loc.longitude },
      elevationM: loc.elevation === undefined ? null : loc.elevation,
      timestamps: isoTimes(hourly.time),
      params: params,
      filledFromFallback: filled,
      filledFlags: flags,
    });
  }
  return series;
}

/** Linear-interpolated percentile (R type 7) of an ascending array. */
function percentile(sorted, p) {
  if (!sorted.length) return null;
  const rank = (p / 100) * (sorted.length - 1);
  const lo = Math.floor(rank);
  const hi = Math.ceil(rank);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (rank - lo);
}

function round3(x) {
  return Math.round(x * 1000) / 1000;
}

/**
 * Percentiles of the accumulated total, returned as hourly increments. Summing the first N
 * increments gives the percentile of the N-hour total, which is what ranking.ensembleBand
 * computes; summing per-hour percentiles would not (p10 of hours << p10 of the total).
 * Each member's running total is non-decreasing, so every order statistic is too and the
 * increments are never negative. Stops at the first hour where any member has no value.
 */
function cumulativePercentiles(members, length, ps) {
  const out = {};
  for (let k = 0; k < ps.length; k++) out[ps[k]] = [];
  const totals = [];
  for (let m = 0; m < members.length; m++) totals.push(0);
  const prev = {};
  for (let k = 0; k < ps.length; k++) prev[ps[k]] = 0;
  let open = members.length > 0;
  for (let t = 0; t < length; t++) {
    if (open) {
      for (let m = 0; m < members.length; m++) {
        const v = members[m][t];
        if (v === null || v === undefined || isNaN(v)) {
          open = false;
          break;
        }
      }
    }
    if (!open) {
      for (let k = 0; k < ps.length; k++) out[ps[k]].push(null);
      continue;
    }
    for (let m = 0; m < members.length; m++) totals[m] += members[m][t];
    const sorted = totals.slice().sort(function (a, b) { return a - b; });
    for (let k = 0; k < ps.length; k++) {
      // round the running total, not the increment, so rounding never accumulates
      const cur = round3(percentile(sorted, ps[k]));
      out[ps[k]].push(round3(Math.max(0, cur - prev[ps[k]])));
      prev[ps[k]] = cur;
    }
  }
  return out;
}

/**
 * Member suffixes of a variable: '' for the control run, '_memberNN' for the rest.
 * Returned as suffixes, not columns, so snowfall and temperature can be paired per member.
 */
function memberSuffixes(hourly, variable) {
  const out = [];
  const keys = Object.keys(hourly);
  for (let i = 0; i < keys.length; i++) {
    if (keys[i] === variable) out.push('');
    else if (keys[i].indexOf(variable + '_member') === 0) out.push(keys[i].slice(variable.length));
  }
  return out;
}

/**
 * One member's hourly water equivalent converted to cm with its own temperature, hour by
 * hour. Converting before the percentiles keeps the band on the same scale as the chart
 * bars; converting afterwards would apply one resort-wide ratio to every member.
 */
function memberCm(sf, t2, length, slrForTemp) {
  const out = [];
  for (let i = 0; i < length; i++) {
    const mm = sf ? sf[i] : null;
    if (mm === null || mm === undefined) {
      out.push(null);
      continue;
    }
    out.push(mm * slrForTemp(t2 ? t2[i] : null));
  }
  return out;
}

/**
 * One series per point with sf_cm_p10/p50/p90 hourly increments, in cm of snow.
 * The `_cm_` in the names is deliberate: a mm/cm mix-up downstream fails loudly.
 * @param {Function} slrForTemp  ranking.slrForTemp, injected so this file stays pure.
 */
function parseEnsemble(payload, points, slrForTemp) {
  if (typeof slrForTemp !== 'function') throw new Error('parseEnsemble needs a slrForTemp function');
  const list = asLocations(payload, points.length);
  const series = [];
  for (let i = 0; i < list.length; i++) {
    const hourly = list[i].hourly;
    const length = hourly.time.length;
    const suffixes = memberSuffixes(hourly, ENSEMBLE_VARIABLES[0]);
    const members = [];
    for (let m = 0; m < suffixes.length; m++) {
      members.push(memberCm(
        hourly[ENSEMBLE_VARIABLES[0] + suffixes[m]],
        hourly[ENSEMBLE_VARIABLES[1] + suffixes[m]],
        length,
        slrForTemp
      ));
    }
    const pct = cumulativePercentiles(members, length, PERCENTILES);
    series.push({
      requested: points[i],
      gridPoint: { lat: list[i].latitude, lon: list[i].longitude },
      timestamps: isoTimes(hourly.time),
      members: members.length,
      params: { sf_cm_p10: pct[10], sf_cm_p50: pct[50], sf_cm_p90: pct[90] },
    });
  }
  return series;
}

// 503 "The service is overloaded" is server-wide (Open-Meteo caps total concurrent
// requests), not our quota; 502/504 and network errors are transient too. Retry those.
const RETRY_DELAYS_MS = [3000, 10000];
const TRANSIENT_STATUS = { 502: true, 503: true, 504: true };

function errorText(e) {
  return String(e && e.message ? e.message : e);
}

function bodyReason(res) {
  return res.json && res.json.reason ? res.json.reason : res.raw;
}

/**
 * http.send with retries on transient failures.
 * @returns {{res: object|null, error: {code: string, message: string}|null, attempts: number}}
 */
function sendWithRetry(http, config, opts) {
  const options = opts || {};
  const delays = options.retryDelaysMs || RETRY_DELAYS_MS;
  let last = null;
  for (let attempt = 0; attempt <= delays.length; attempt++) {
    if (attempt > 0) {
      if (options.log) options.log('retry ' + attempt + '/' + delays.length + ' in ' + delays[attempt - 1] + ' ms: ' + last.message);
      if (options.sleep) options.sleep(delays[attempt - 1]);
    }
    let res;
    try {
      res = http.send(config);
    } catch (e) {
      last = { code: 'network', message: errorText(e) };
      continue;
    }
    if (TRANSIENT_STATUS[res.statusCode]) {
      last = { code: res.statusCode === 503 ? 'overloaded' : 'http_error', message: 'http ' + res.statusCode + ': ' + trim(bodyReason(res), 200) };
      continue;
    }
    return { res: res, error: null, attempts: attempt + 1 };
  }
  return { res: null, error: last, attempts: delays.length + 1 };
}

/**
 * Send every chunk, pacing weighted calls so one run stays inside the per-minute free
 * quota. A transient failure (after retries) costs one chunk and keeps going; a 429 stops
 * the loop but keeps the chunks already parsed. A 400 stops the dataset with a throw,
 * because every further chunk would fail the same way.
 * @returns {{series: object[], errors: object[], weight: number, values: number}}
 */
function fetchChunks(http, base, req, parse, opts) {
  const options = opts || {};
  const chunks = chunkPoints(req.points, req.chunkSize);
  const members = req.members || 1;
  const budget = options.minuteBudget || MINUTE_BUDGET;
  const pause = options.sleep || null;
  const out = { series: [], errors: [], weight: 0, values: 0 };
  let spent = 0;
  for (let c = 0; c < chunks.length; c++) {
    const weight = callWeight(chunks[c].length, req.hourly.length, req.models.length, members);
    if (spent > 0 && spent + weight > budget) {
      if (options.log) options.log('pacing: ' + spent + ' weighted calls this minute, waiting ' + MINUTE_PAUSE_MS + ' ms');
      if (pause) pause(MINUTE_PAUSE_MS);
      spent = 0;
    }
    const url = buildUrl(base, {
      points: chunks[c],
      hourly: req.hourly,
      models: req.models,
      hours: req.hours,
    });
    const sent = sendWithRetry(http, {
      url: url,
      method: 'GET',
      headers: { Accept: 'application/json' },
      timeout: options.timeoutSeconds === undefined ? 60 : options.timeoutSeconds,
    }, options);
    if (sent.error) {
      out.errors.push({
        chunk: c,
        points: chunks[c].length,
        code: sent.error.code,
        message: sent.error.message + ' (' + sent.attempts + ' attempts)',
      });
      continue;
    }
    spent += weight;
    const res = sent.res;
    if (res.statusCode === 429) {
      out.errors.push({
        chunk: c,
        points: chunks[c].length,
        code: 'rate_limited',
        message: 'open-meteo http 429: ' + trim(bodyReason(res), 200)
          + (retryAfter(res) === null ? '' : ' (retry after ' + retryAfter(res) + 's)'),
      });
      break;
    }
    if (res.statusCode !== 200) throw apiError(res.statusCode, bodyReason(res));
    const parsed = parse(res.json, chunks[c]);
    for (let i = 0; i < parsed.length; i++) out.series.push(parsed[i]);
    out.weight += weight;
    out.values += chunks[c].length * req.hourly.length * req.models.length * members * req.hours;
    if (options.log) options.log(req.models.join('+') + ' chunk ' + c + ': ' + parsed.length + ' points');
  }
  return out;
}

/** Retry-After header in seconds, or null when the response carries none. */
function retryAfter(res) {
  const headers = res && res.headers ? res.headers : null;
  if (!headers) return null;
  const keys = Object.keys(headers);
  for (let i = 0; i < keys.length; i++) {
    if (keys[i].toLowerCase() === 'retry-after') {
      const n = Number(headers[keys[i]]);
      return isNaN(n) ? null : n;
    }
  }
  return null;
}

/**
 * Deterministic forecast for points that share one national model.
 * @param {{send: Function}} http
 * @param {{points: object[], model: string, fallback?: string|null, hours?: number, chunkSize?: number}} req
 */
function fetchForecast(http, req, opts) {
  const models = [req.model];
  if (req.fallback && req.fallback !== req.model) models.push(req.fallback);
  return fetchChunks(http, FORECAST_URL, {
    points: req.points,
    hourly: Object.keys(VARIABLES),
    models: models,
    hours: req.hours || FORECAST_HOURS,
    chunkSize: req.chunkSize,
  }, function (json, points) { return parseForecast(json, points, models); }, opts);
}

/**
 * Ensemble percentiles for any points, in cm.
 * @param {{points: object[], slrForTemp: Function, model?: string, hours?: number, chunkSize?: number}} req
 */
function fetchEnsemble(http, req, opts) {
  return fetchChunks(http, ENSEMBLE_URL, {
    points: req.points,
    hourly: ENSEMBLE_VARIABLES,
    models: [req.model || ENSEMBLE.model],
    hours: req.hours || ENSEMBLE_HOURS,
    chunkSize: req.chunkSize || ENSEMBLE_CHUNK_SIZE,
    members: ENSEMBLE_MEMBERS,
  }, function (json, points) { return parseEnsemble(json, points, req.slrForTemp); }, opts);
}

/**
 * Latest model initialisation time for a domain, as ISO UTC, or null with an error.
 * @returns {{initTime: string|null, error: object|null}}
 */
function fetchInitTime(http, domain, opts) {
  const sent = sendWithRetry(http, { url: META_URL + domain + '/static/meta.json', method: 'GET', timeout: 20 }, opts);
  if (sent.error) {
    return { initTime: null, error: { code: sent.error.code, message: domain + ': ' + sent.error.message } };
  }
  const res = sent.res;
  const t = res.statusCode === 200 && res.json ? res.json.last_run_initialisation_time : null;
  if (typeof t !== 'number') {
    return { initTime: null, error: { code: 'no_meta', message: domain + ': http ' + res.statusCode } };
  }
  return { initTime: new Date(t * 1000).toISOString(), error: null };
}

/** Index series by "lat,lon" of the requested point, so chunk order cannot misalign rows. */
function indexByCoord(series) {
  const out = {};
  for (let i = 0; i < series.length; i++) {
    const point = series[i].requested;
    if (!point) continue;
    out[point.lat + ',' + point.lon] = series[i];
  }
  return out;
}

module.exports = {
  FORECAST_URL: FORECAST_URL,
  ENSEMBLE_URL: ENSEMBLE_URL,
  META_URL: META_URL,
  FORECAST_HOURS: FORECAST_HOURS,
  ENSEMBLE_HOURS: ENSEMBLE_HOURS,
  CHUNK_SIZE: CHUNK_SIZE,
  ENSEMBLE_CHUNK_SIZE: ENSEMBLE_CHUNK_SIZE,
  ENSEMBLE_MEMBERS: ENSEMBLE_MEMBERS,
  MINUTE_LIMIT: MINUTE_LIMIT,
  MINUTE_BUDGET: MINUTE_BUDGET,
  VARIABLES: VARIABLES,
  ENSEMBLE_VARIABLES: ENSEMBLE_VARIABLES,
  MODELS: MODELS,
  FALLBACK: FALLBACK,
  ENSEMBLE: ENSEMBLE,
  modelFor: modelFor,
  buildUrl: buildUrl,
  chunkPoints: chunkPoints,
  callWeight: callWeight,
  parseForecast: parseForecast,
  parseEnsemble: parseEnsemble,
  percentile: percentile,
  cumulativePercentiles: cumulativePercentiles,
  fetchForecast: fetchForecast,
  fetchEnsemble: fetchEnsemble,
  fetchInitTime: fetchInitTime,
  sendWithRetry: sendWithRetry,
  RETRY_DELAYS_MS: RETRY_DELAYS_MS,
  indexByCoord: indexByCoord,
};
