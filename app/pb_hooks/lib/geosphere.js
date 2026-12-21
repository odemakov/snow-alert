// GeoSphere Dataset API client. Transport is injected: goja has $http.send, node --test
// has a fake. One request per dataset for every resort, because `lat_lon` accepts
// repeated `lat,lon` pairs. Docs: https://dataset.api.hub.geosphere.at/v1/docs/
// Licence: CC BY 4.0, attribution "GeoSphere Austria" required.

const BASE = 'https://dataset.api.hub.geosphere.at';

// JSON/CSV cap is 1M values, counted as params * timesteps * locations.
const VALUE_CAP = 500000;

function outsideBounds(message) {
  const err = new Error('outside dataset bounds: ' + message);
  err.code = 'outside_bounds';
  return err;
}

function apiError(status, body) {
  const err = new Error('geosphere http ' + status + ': ' + trim(body, 300));
  err.code = status === 429 ? 'rate_limited' : status === 400 ? 'bad_request' : 'http_error';
  err.status = status;
  return err;
}

function trim(s, n) {  const str = String(s === undefined || s === null ? '' : s);
  return str.length > n ? str.slice(0, n) + '...' : str;
}

/**
 * Build the path (without host) for a timeseries request.
 * @param {object} req
 * @param {string} req.resourceId   e.g. "nwp-v2-1h-1km"
 * @param {string} req.mode         "forecast" | "historical" | "current"
 * @param {string[]} req.parameters e.g. ["sf","snowlmt","2t"]
 * @param {{lat: number, lon: number}[]} req.points
 * @param {object} [req.extra]      forecast_offset, start, end
 */
function buildPath(req) {
  const parts = [];
  parts.push('/v1/timeseries/' + req.mode + '/' + req.resourceId);
  parts.push('parameters=' + req.parameters.join(','));
  for (let i = 0; i < req.points.length; i++) {
    parts.push('lat_lon=' + req.points[i].lat + ',' + req.points[i].lon);
  }
  const extra = req.extra || {};
  const keys = Object.keys(extra);
  for (let i = 0; i < keys.length; i++) {
    if (extra[keys[i]] === undefined || extra[keys[i]] === null) continue;
    parts.push(encodeURIComponent(keys[i]) + '=' + encodeURIComponent(extra[keys[i]]));
  }
  return parts[0] + '?' + parts.slice(1).join('&');
}

/**
 * Split points into groups that keep the response under the value cap.
 * Assumes the longest horizon (61 steps) so a chunk never overflows.
 */
function chunkPoints(points, parameterCount, steps, cap) {
  const maxValues = cap === undefined ? VALUE_CAP : cap;
  const perPoint = Math.max(1, parameterCount * (steps || 61));
  const size = Math.max(1, Math.floor(maxValues / perPoint));
  const chunks = [];
  for (let i = 0; i < points.length; i += size) chunks.push(points.slice(i, i + size));
  return chunks;
}

/**
 * Turn a GeoJSON FeatureCollection into one series per point, in request order.
 * Shape per raw/geosphere-dataset-api.md: top-level timestamps + reference_time,
 * one feature per point with properties.parameters.<name>.data[].
 */
function parseTimeseries(payload, points) {
  if (!payload || !payload.timestamps) {
    throw new Error('unexpected payload: missing timestamps (forecast mode is prerelease)');
  }
  const features = payload.features || [];
  const series = [];
  for (let i = 0; i < features.length; i++) {
    const props = features[i].properties || {};
    const paramsIn = props.parameters || {};
    const params = {};
    const names = Object.keys(paramsIn);
    for (let j = 0; j < names.length; j++) {
      const entry = paramsIn[names[j]];
      params[names[j]] = entry && entry.data ? entry.data : [];
    }
    const coords = (features[i].geometry && features[i].geometry.coordinates) || null;
    series.push({
      // requested vs returned grid point, so a wrong catalogue coordinate is visible
      requested: points[i] || null,
      gridPoint: coords && coords.length >= 2 ? { lat: coords[1], lon: coords[0] } : null,
      timestamps: payload.timestamps,
      params: params,
    });
  }
  return {
    referenceTime: payload.reference_time || null,
    timestamps: payload.timestamps,
    datapointCount: payload.datapoints === undefined ? null : payload.datapoints,
    series: series,
  };
}

/**
 * Fetch a timeseries for many points, chunked, with a typed error per failure mode.
 * @param {{send: Function}} http  $http.send in PocketBase, a fake in tests
 * @param {object} req             see buildPath
 * @param {{timeoutSeconds?: number, log?: Function}} [opts]
 */
function fetchTimeseries(http, req, opts) {
  const options = opts || {};
  const chunks = chunkPoints(req.points, req.parameters.length, 61);
  const merged = { referenceTime: null, timestamps: null, datapointCount: 0, series: [] };
  const errors = [];

  for (let c = 0; c < chunks.length; c++) {
    const path = buildPath({
      resourceId: req.resourceId,
      mode: req.mode,
      parameters: req.parameters,
      points: chunks[c],
      extra: req.extra,
    });
    let res;
    try {
      res = http.send({
        url: BASE + path,
        method: 'GET',
        headers: { Accept: 'application/json' },
        timeout: options.timeoutSeconds === undefined ? 60 : options.timeoutSeconds,
      });
    } catch (e) {
      errors.push({ chunk: c, code: 'network', message: String(e && e.message ? e.message : e) });
      continue;
    }
    if (res.statusCode !== 200) {
      const body = res.raw || '';
      if (res.statusCode === 400 && String(body).indexOf('outside of dataset bounds') !== -1) {
        // expected for CH/FR/IT points on Austria-only datasets (D6)
        errors.push({ chunk: c, code: 'outside_bounds', message: trim(body, 200) });
        continue;
      }
      throw apiError(res.statusCode, body);
    }
    const parsed = parseTimeseries(res.json, chunks[c]);
    if (!merged.timestamps) merged.timestamps = parsed.timestamps;
    if (parsed.referenceTime) merged.referenceTime = parsed.referenceTime;
    merged.datapointCount += parsed.datapointCount || 0;
    for (let i = 0; i < parsed.series.length; i++) merged.series.push(parsed.series[i]);
    if (options.log) options.log(req.resourceId + ' chunk ' + c + ': ' + parsed.series.length + ' points');
  }

  return {
    series: merged.series,
    timestamps: merged.timestamps,
    referenceTime: merged.referenceTime,
    datapointCount: merged.datapointCount,
    errors: errors,
  };
}

/** Merge two forecasts by parameter name: deterministic base + ensemble percentiles. */
function mergeParams(base, extra) {
  const params = {};
  const baseKeys = base && base.params ? Object.keys(base.params) : [];
  for (let i = 0; i < baseKeys.length; i++) params[baseKeys[i]] = base.params[baseKeys[i]];
  const extraKeys = extra && extra.params ? Object.keys(extra.params) : [];
  for (let i = 0; i < extraKeys.length; i++) {
    if (params[extraKeys[i]] === undefined) params[extraKeys[i]] = extra.params[extraKeys[i]];
  }
  return { timestamps: base ? base.timestamps : extra.timestamps, params: params };
}

/** Index parsed series by "lat,lon" of the requested point, so chunk order cannot misalign rows. */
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
  BASE: BASE,
  VALUE_CAP: VALUE_CAP,
  buildPath: buildPath,
  chunkPoints: chunkPoints,
  parseTimeseries: parseTimeseries,
  fetchTimeseries: fetchTimeseries,
  mergeParams: mergeParams,
  indexByCoord: indexByCoord,
  outsideBounds: outsideBounds,
};
