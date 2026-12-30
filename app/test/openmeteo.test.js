// Open-Meteo adapter tests: URL grammar, model choice, response parsing, fallback fill,
// ensemble percentiles and the failure modes the collector must survive. Offline: the
// transport is a fake.

const test = require('node:test');
const assert = require('node:assert/strict');

const om = require('../pb_hooks/lib/openmeteo.js');
const ranking = require('../pb_hooks/lib/ranking.js');
const collector = require('../pb_hooks/lib/collector.js');

const TIMES = ['2026-12-21T14:00', '2026-12-21T15:00', '2026-12-21T16:00'];

/** One location as Open-Meteo returns it, keys suffixed per model when several. */
function location(point, columns) {
  return {
    latitude: point.lat + 0.001,
    longitude: point.lon - 0.001,
    elevation: 1500,
    hourly_units: {},
    hourly: Object.assign({ time: TIMES }, columns),
  };
}

function pointsFromUrl(url) {
  const lat = url.match(/latitude=([^&]+)/)[1].split(',');
  const lon = url.match(/longitude=([^&]+)/)[1].split(',');
  return lat.map((v, i) => ({ lat: Number(v), lon: Number(lon[i]) }));
}

test('buildUrl lists coordinates comma-joined and pins UTC, m/s and the horizon', () => {
  const url = om.buildUrl(om.FORECAST_URL, {
    points: [{ lat: 46.1, lon: 7.2 }, { lat: 47.1, lon: 10.2 }],
    hourly: ['snowfall_water_equivalent', 'snowfall_height'],
    models: ['italia_meteo_arpae_icon_2i', 'icon_seamless'],
    hours: 72,
  });
  assert.equal(
    url,
    'https://api.open-meteo.com/v1/forecast?latitude=46.1,47.1&longitude=7.2,10.2'
      + '&hourly=snowfall_water_equivalent,snowfall_height'
      + '&models=italia_meteo_arpae_icon_2i,icon_seamless&forecast_hours=72'
      + '&timezone=UTC&wind_speed_unit=ms'
  );
});

test('modelFor picks the national model and falls back to DWD ICON', () => {
  assert.equal(om.modelFor('AT').model, 'geosphere_seamless');
  assert.equal(om.modelFor('CH').model, 'meteoswiss_icon_seamless');
  assert.equal(om.modelFor('LI').model, 'meteoswiss_icon_seamless');
  assert.equal(om.modelFor('FR').model, 'meteofrance_seamless');
  assert.equal(om.modelFor('IT').model, 'italia_meteo_arpae_icon_2i');
  assert.equal(om.modelFor('DE').model, 'icon_seamless');
  assert.equal(om.modelFor('SI').model, 'icon_seamless');
});

test('forecast plus fallback weighs 1.4 calls per location (7 variables x 2 models = 14)', () => {
  assert.equal(Object.keys(om.VARIABLES).length, 7);
  assert.equal(om.VARIABLES.wind_speed_10m, 'ws');
  assert.equal(om.VARIABLES.wind_direction_10m, 'wdir');
  assert.equal(om.VARIABLES.wind_gusts_10m, '10fg');
  assert.equal(om.callWeight(50, 7, 2), 70);
  assert.equal(om.callWeight(50, 15, 1), 75);
});

test('ensemble members are billed as models: 4 calls per location for ICON-D2-EPS', () => {
  // 2 variables x 20 members / 10 = 4 calls per location, per Open-Meteo ensemble docs.
  assert.equal(om.callWeight(50, om.ENSEMBLE_VARIABLES.length, 1, om.ENSEMBLE_MEMBERS), 200);
  assert.equal(om.callWeight(1, om.ENSEMBLE_VARIABLES.length, 1, om.ENSEMBLE_MEMBERS), 4);
  assert.equal(om.callWeight(50, om.ENSEMBLE_VARIABLES.length, 1), 50, 'members default to 1');
  assert.equal(om.ENSEMBLE_CHUNK_SIZE * 4 <= om.MINUTE_LIMIT, true, 'one ensemble chunk fits the minutely limit');
});

test('the ensemble request asks for temperature too and reports the member-weighted cost', () => {
  assert.deepEqual(om.ENSEMBLE_VARIABLES, ['snowfall_water_equivalent', 'temperature_2m']);
  let url = '';
  const http = {
    send(config) {
      url = config.url;
      return {
        statusCode: 200,
        json: location(pointsFromUrl(config.url)[0], {
          snowfall_water_equivalent: [1, 1, 1],
          temperature_2m: [-5, -5, -5],
        }),
      };
    },
  };
  const res = om.fetchEnsemble(http, { points: [{ lat: 46, lon: 7 }], slrForTemp: ranking.slrForTemp });
  assert.ok(url.indexOf('hourly=snowfall_water_equivalent,temperature_2m') !== -1, url);
  assert.equal(res.weight, 4);
});

test('ensemble chunks stay small enough that one request cannot blow the minutely quota', () => {
  const chunks = om.chunkPoints(Array.from({ length: 174 }, (_, i) => ({ lat: 46, lon: 7 })), om.ENSEMBLE_CHUNK_SIZE);
  assert.equal(chunks.length, 8);
  assert.equal(chunks[0].length, 24);
  assert.equal(chunks[7].length, 6);
});

test('chunkPoints splits at the chunk size without losing points', () => {
  const points = [];
  for (let i = 0; i < 174; i++) points.push({ lat: 46 + i * 0.01, lon: 7 });
  const chunks = om.chunkPoints(points, 50);
  assert.deepEqual(chunks.map((c) => c.length), [50, 50, 50, 24]);
});

test('parseForecast maps names to ranking params and fills national nulls from the fallback', () => {
  const p = { lat: 45.92, lon: 6.87 };
  const payload = location(p, {
    snowfall_water_equivalent_meteofrance_seamless: [1, 2, null],
    snowfall_water_equivalent_icon_seamless: [9, 9, 3],
    precipitation_meteofrance_seamless: [1, 5, null],
    precipitation_icon_seamless: [9, 9, 4],
    snowfall_height_meteofrance_seamless: [null, null, null],
    snowfall_height_icon_seamless: [1200, 1300, 1400],
    temperature_2m_meteofrance_seamless: [-2, -3, -4],
    temperature_2m_icon_seamless: [0, 0, 0],
    wind_speed_10m_meteofrance_seamless: [3, 4, null],
    wind_speed_10m_icon_seamless: [2, 2, 2],
    wind_direction_10m_meteofrance_seamless: [270, 300, null],
    wind_direction_10m_icon_seamless: [180, 180, 180],
    wind_gusts_10m_meteofrance_seamless: [5, 6, 7],
    wind_gusts_10m_icon_seamless: [1, 1, 1],
  });
  const series = om.parseForecast(payload, [p], ['meteofrance_seamless', 'icon_seamless']);
  assert.equal(series.length, 1);
  assert.deepEqual(series[0].params.sf, [1, 2, 3]);
  assert.deepEqual(series[0].params.snowlmt, [1200, 1300, 1400]);
  assert.deepEqual(series[0].params['2t'], [-2, -3, -4]);
  assert.deepEqual(series[0].params.ws, [3, 4, 2]);
  assert.deepEqual(series[0].params.wdir, [270, 300, 180]);
  assert.deepEqual(series[0].params['10fg'], [5, 6, 7]);
  assert.deepEqual(series[0].filledFromFallback, { sf: 1, rain: 1, snowlmt: 3, '2t': 0, ws: 1, wdir: 1, '10fg': 0 });
  // rain = precipitation - snowfall water equivalent, never negative
  assert.deepEqual(series[0].params.rain, [0, 3, 1]);
  assert.deepEqual(series[0].filledFlags.sf, [0, 0, 1]);
  assert.deepEqual(series[0].filledFlags.snowlmt, [1, 1, 1]);
  assert.deepEqual(series[0].requested, p);
  assert.equal(series[0].timestamps[0], '2026-12-21T14:00:00Z');
});

test('parseForecast reads unsuffixed keys when only one model was requested', () => {
  const p = { lat: 47.4, lon: 10.9 };
  const payload = location(p, {
    snowfall_water_equivalent: [0.5, 0.5, 0.5],
    precipitation: [0.5, 0.5, 0.5],
    snowfall_height: [900, 900, 900],
    temperature_2m: [-5, -5, -5],
    wind_gusts_10m: [3, 3, 3],
  });
  const series = om.parseForecast(payload, [p], ['icon_seamless']);
  assert.deepEqual(series[0].params.sf, [0.5, 0.5, 0.5]);
});

test('parseForecast fails loudly on an error body or a location count mismatch', () => {
  assert.throws(() => om.parseForecast({ error: true, reason: 'Invalid model' }, [{ lat: 1, lon: 1 }], ['x']), /Invalid model/);
  assert.throws(() => om.parseForecast([], [{ lat: 1, lon: 1 }], ['x']), /0 locations for 1/);
});

test('cumulativePercentiles: window sums equal the percentile of the window total', () => {
  // Member A snows early, B late, C never. Per-hour p50 would be 0 every hour (sum 0);
  // the median 2 h total is 4.
  const members = [[4, 0], [0, 6], [0, 0]];
  const pct = om.cumulativePercentiles(members, 2, [10, 50, 90]);
  assert.deepEqual(pct[50], [0, 4]);
  assert.equal(pct[50][0] + pct[50][1], 4);
  assert.ok(pct[90][0] + pct[90][1] > 4);
  pct[10].concat(pct[50], pct[90]).forEach((v) => assert.ok(v >= 0));
});

test('cumulativePercentiles stops at the horizon instead of inventing values', () => {
  const pct = om.cumulativePercentiles([[1, null, 1], [1, 1, 1]], 3, [50]);
  assert.deepEqual(pct[50], [1, null, null]);
});

test('parseEnsemble uses the control run and every member column', () => {
  const p = { lat: 46.96, lon: 11.0 };
  const payload = location(p, {
    snowfall_water_equivalent: [1, 1, 1],
    snowfall_water_equivalent_member01: [2, 2, 2],
    snowfall_water_equivalent_member02: [3, 3, 3],
    temperature_2m: [0, 0, 0],
    temperature_2m_member01: [0, 0, 0],
    temperature_2m_member02: [0, 0, 0],
  });
  const series = om.parseEnsemble(payload, [p], ranking.slrForTemp);
  assert.equal(series[0].members, 3);
  // slr 1.0 at 0 C, so cm == mm here
  assert.deepEqual(series[0].params.sf_cm_p50, [2, 2, 2]);
  assert.equal(series[0].params.sf_p50, undefined, 'mm percentiles must not leak out');
});

test('parseEnsemble converts each member with its own temperature before the percentiles', () => {
  const p = { lat: 46.96, lon: 11.0 };
  const payload = {
    latitude: p.lat,
    longitude: p.lon,
    hourly: {
      time: ['2026-12-21T14:00', '2026-12-21T15:00'],
      // control: cold, snows in hour 1; member01: warm, snows in hour 2
      snowfall_water_equivalent: [2, 0],
      temperature_2m: [-10, -10],
      snowfall_water_equivalent_member01: [0, 2],
      temperature_2m_member01: [10, 10],
    },
  };
  const series = om.parseEnsemble(payload, [p], ranking.slrForTemp);
  const params = series[0].params;
  // control 2 mm at -10 C -> slr 1.5 -> 3 cm; member01 2 mm at +10 C -> slr 0.7 -> 1.4 cm
  const sum = (a) => Math.round((a[0] + a[1]) * 1000) / 1000;
  assert.equal(sum(params.sf_cm_p50), 2.2);
  assert.equal(sum(params.sf_cm_p90), 2.84);
  assert.ok(params.sf_cm_p10[0] + params.sf_cm_p10[1] < params.sf_cm_p50[0] + params.sf_cm_p50[1]);
});

test('parseEnsemble refuses to guess the ratio when no conversion is given', () => {
  const p = { lat: 46.96, lon: 11.0 };
  const payload = location(p, { snowfall_water_equivalent: [1, 1, 1], temperature_2m: [0, 0, 0] });
  assert.throws(() => om.parseEnsemble(payload, [p]), /slrForTemp/);
});

test('fetchForecast sends one request per chunk and keeps series keyed by requested point', () => {
  const calls = [];
  const http = {
    send(config) {
      calls.push(config.url);
      const pts = pointsFromUrl(config.url);
      return {
        statusCode: 200,
        json: pts.map((p) => location(p, {
          snowfall_water_equivalent_geosphere_seamless: [1, 1, 1],
          snowfall_water_equivalent_icon_seamless: [0, 0, 0],
        })),
      };
    },
  };
  const points = [];
  for (let i = 0; i < 120; i++) points.push({ lat: 46 + i * 0.001, lon: 11 });
  const res = om.fetchForecast(http, { points: points, model: 'geosphere_seamless', fallback: 'icon_seamless' });
  assert.equal(calls.length, 3);
  assert.equal(res.series.length, 120);
  assert.equal(res.weight, 168, '120 locations x 1.4 (7 vars x 2 models)');
  assert.ok(calls[0].indexOf('models=geosphere_seamless,icon_seamless') !== -1);
  const indexed = om.indexByCoord(res.series);
  assert.ok(indexed[points[119].lat + ',' + points[119].lon]);
});

test('fetchForecast does not request the fallback twice when it is the national model', () => {
  let url = '';
  const http = {
    send(config) {
      url = config.url;
      return { statusCode: 200, json: location(pointsFromUrl(config.url)[0], { snowfall_water_equivalent: [0, 0, 0] }) };
    },
  };
  om.fetchForecast(http, { points: [{ lat: 47.4, lon: 10.9 }], model: 'icon_seamless', fallback: 'icon_seamless' });
  assert.ok(url.indexOf('models=icon_seamless&') !== -1);
});

test('fetchForecast records a 429 as a chunk error and keeps earlier chunks', () => {
  let n = 0;
  const http = {
    send(config) {
      n++;
      if (n > 1) {
        return {
          statusCode: 429,
          headers: { 'Retry-After': '42' },
          json: { error: true, reason: 'Minutely API request limit exceeded' },
        };
      }
      const pts = pointsFromUrl(config.url);
      return { statusCode: 200, json: pts.map((p) => location(p, {})) };
    },
  };
  const points = [];
  for (let i = 0; i < 60; i++) points.push({ lat: 46 + i * 0.001, lon: 7 });
  const res = om.fetchForecast(http, { points: points, model: 'x' });
  assert.equal(res.series.length, 50, 'chunk 0 survives the 429 on chunk 1');
  assert.equal(res.errors.length, 1);
  assert.equal(res.errors[0].code, 'rate_limited');
  assert.match(res.errors[0].message, /retry after 42s/);
});

test('fetchForecast throws a typed error on a bad request', () => {
  const bad = { send: () => ({ statusCode: 400, json: { error: true, reason: 'Cannot initialize MultiDomains' } }) };
  assert.throws(() => om.fetchForecast(bad, { points: [{ lat: 46, lon: 7 }], model: 'x' }), (e) => e.code === 'bad_request' && /MultiDomains/.test(e.message));
});

test('fetchChunks paces weighted calls: sleeps a minute instead of bursting past the quota', () => {
  const slept = [];
  const http = {
    send(config) {
      const pts = pointsFromUrl(config.url);
      return { statusCode: 200, json: pts.map((p) => location(p, {})) };
    },
  };
  const points = [];
  for (let i = 0; i < 120; i++) points.push({ lat: 46 + i * 0.001, lon: 7 });
  // 120 locations x 4 calls (ensemble) = 480 weighted calls; budget 450 -> one pause.
  const res = om.fetchEnsemble(http, { points: points, slrForTemp: ranking.slrForTemp }, {
    sleep: (ms) => slept.push(ms),
  });
  assert.deepEqual(slept, [60000]);
  assert.equal(res.weight, 480);
  assert.equal(res.series.length, 120);
  assert.equal(res.errors.length, 0);
});

test('a full 174-resort ensemble run needs at most two minute pauses and never exceeds the budget', () => {
  const slept = [];
  const http = {
    send(config) {
      const pts = pointsFromUrl(config.url);
      return { statusCode: 200, json: pts.map((p) => location(p, {})) };
    },
  };
  const points = [];
  for (let i = 0; i < 174; i++) points.push({ lat: 46 + i * 0.001, lon: 7 });
  const res = om.fetchEnsemble(http, { points: points, slrForTemp: ranking.slrForTemp }, {
    sleep: (ms) => slept.push(ms),
  });
  assert.equal(res.weight, 696);
  assert.equal(res.series.length, 174);
  assert.ok(slept.length <= 2, 'pauses: ' + slept.length);
});

test('fetchForecast records a chunk that keeps failing after retries and keeps going', () => {
  const urls = [];
  const http = {
    send(config) {
      urls.push(config.url);
      if (config.url.indexOf('latitude=46,') !== -1) throw new Error('dial tcp: timeout');
      return { statusCode: 200, json: pointsFromUrl(config.url).map((p) => location(p, {})) };
    },
  };
  const points = [];
  for (let i = 0; i < 60; i++) points.push({ lat: 46 + i * 0.001, lon: 7 });
  const res = om.fetchForecast(http, { points: points, model: 'x' }, { retryDelaysMs: [0, 0] });
  assert.equal(urls.length, 4, '3 attempts for chunk 0, 1 for chunk 1');
  assert.equal(res.errors[0].code, 'network');
  assert.equal(res.errors[0].points, 50);
  assert.equal(res.series.length, 10);
});

test('a 503 overload is retried with the configured delays, then succeeds', () => {
  let n = 0;
  const slept = [];
  const http = {
    send(config) {
      n++;
      if (n < 3) return { statusCode: 503, json: { error: true, reason: 'The service is overloaded' } };
      return { statusCode: 200, json: location(pointsFromUrl(config.url)[0], {}) };
    },
  };
  const res = om.fetchForecast(http, { points: [{ lat: 46, lon: 7 }], model: 'x' }, {
    retryDelaysMs: [3000, 10000],
    sleep: (ms) => slept.push(ms),
  });
  assert.equal(n, 3);
  assert.deepEqual(slept, [3000, 10000]);
  assert.equal(res.errors.length, 0);
  assert.equal(res.series.length, 1);
});

test('a 503 that never clears becomes an overloaded chunk error, not a throw', () => {
  const http = { send: () => ({ statusCode: 503, json: { error: true, reason: 'The service is overloaded' } }) };
  const res = om.fetchForecast(http, { points: [{ lat: 46, lon: 7 }], model: 'x' }, { retryDelaysMs: [0] });
  assert.equal(res.errors[0].code, 'overloaded');
  assert.match(res.errors[0].message, /overloaded \(2 attempts\)/);
});

test('a 400 is not retried', () => {
  let n = 0;
  const http = { send: () => { n++; return { statusCode: 400, json: { error: true, reason: 'bad' } }; } };
  assert.throws(() => om.fetchForecast(http, { points: [{ lat: 46, lon: 7 }], model: 'x' }, { retryDelaysMs: [0, 0] }));
  assert.equal(n, 1);
});

test('fetchInitTime turns meta.json into ISO UTC and reports a miss without throwing', () => {
  const ok = { send: () => ({ statusCode: 200, json: { last_run_initialisation_time: 1798113600 } }) };
  assert.deepEqual(om.fetchInitTime(ok, 'italia_meteo_arpae_icon_2i'), { initTime: '2026-12-24T12:00:00.000Z', error: null });
  const missing = { send: () => ({ statusCode: 404, json: { error: true } }) };
  assert.equal(om.fetchInitTime(missing, 'nope').error.code, 'no_meta');
  const busy = { send: () => ({ statusCode: 503, json: { error: true, reason: 'The service is overloaded' } }) };
  assert.equal(om.fetchInitTime(busy, 'x', { retryDelaysMs: [0] }).error.code, 'overloaded');
});

test('collector groups resorts by model and computes the guard helpers', () => {
  const groups = collector.groupByModel([
    { slug: 'a', country: 'CH' },
    { slug: 'b', country: 'AT' },
    { slug: 'c', country: 'LI' },
  ], om.modelFor);
  assert.deepEqual(groups.map((g) => g.config.model), ['meteoswiss_icon_seamless', 'geosphere_seamless']);
  assert.deepEqual(groups[0].resorts.map((r) => r.slug), ['a', 'c']);
  const now = Date.parse('2026-12-21T15:00:00Z');
  assert.equal(collector.minutesSince('2026-12-21 14:00:00.000Z', now), 60);
  assert.equal(collector.minutesSince('', now), null);
  const summary = collector.summariseMissing('geosphere_seamless', ['a', 'b', 'c', 'd', 'e', 'f', 'g'], 30);
  assert.equal(summary.code, 'no_series');
  assert.equal(summary.message, '7/30 resorts without forecast: a, b, c, d, e, +2 more');
  assert.equal(collector.oldest(['2026-12-21T12:00:00.000Z', null, '2026-12-21T09:00:00.000Z']), '2026-12-21T09:00:00.000Z');
});
