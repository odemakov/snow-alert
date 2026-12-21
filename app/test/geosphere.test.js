// GeoSphere adapter tests: URL grammar, chunking, GeoJSON parsing, and the failure modes
// the collector must survive. Transport is a fake, so these run offline.

const test = require('node:test');
const assert = require('node:assert/strict');

const geosphere = require('../pb_hooks/lib/geosphere.js');

function payload(points, referenceTime) {
  return {
    reference_time: referenceTime || '2026-12-15T00:00:00+00:00',
    timestamps: ['2026-12-15T01:00:00+00:00', '2026-12-15T02:00:00+00:00'],
    datapoints: points.length * 4,
    features: points.map((p) => ({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [p.lon, p.lat] },
      properties: {
        parameters: {
          sf: { name: 'sf', unit: 'kg m-2', data: [1.5, 0.5] },
          snowlmt: { name: 'snowlmt', unit: 'm', data: [800, 900] },
        },
      },
    })),
  };
}

test('buildPath repeats lat_lon for every point and keeps parameters comma-joined', () => {
  const path = geosphere.buildPath({
    resourceId: 'nwp-v2-1h-1km',
    mode: 'forecast',
    parameters: ['sf', 'snowlmt'],
    points: [{ lat: 46.1, lon: 7.2 }, { lat: 47.1, lon: 10.2 }],
  });
  assert.equal(
    path,
    '/v1/timeseries/forecast/nwp-v2-1h-1km?parameters=sf,snowlmt&lat_lon=46.1,7.2&lat_lon=47.1,10.2'
  );
});

test('buildPath appends forecast_offset and url-encodes extra params', () => {
  const path = geosphere.buildPath({
    resourceId: 'nwp-v2-1h-1km',
    mode: 'forecast',
    parameters: ['sf'],
    points: [{ lat: 46, lon: 7 }],
    extra: { forecast_offset: 1, start: '2026-12-15T00:00' },
  });
  assert.ok(path.indexOf('forecast_offset=1') !== -1);
  assert.ok(path.indexOf('start=2026-12-15T00%3A00') !== -1);
});

test('buildPath and BASE compose to a single /v1, no doubled prefix', () => {
  const path = geosphere.buildPath({
    resourceId: 'nwp-v2-1h-1km',
    mode: 'forecast',
    parameters: ['sf'],
    points: [{ lat: 46, lon: 7 }],
  });
  const url = geosphere.BASE + path;
  assert.equal(url.indexOf('/v1/timeseries/forecast/nwp-v2-1h-1km'), url.indexOf('https://dataset.api.hub.geosphere.at') + 'https://dataset.api.hub.geosphere.at'.length);
  assert.equal(url.indexOf('/v1/v1'), -1);
  assert.equal(url.indexOf('//v1'), -1);
});

test('chunkPoints keeps params x steps x points under the value cap', () => {
  const points = [];
  for (let i = 0; i < 150; i++) points.push({ lat: 46 + i * 0.01, lon: 7 });
  const chunks = geosphere.chunkPoints(points, 4, 61, 10000);
  assert.ok(chunks.length > 1);
  chunks.forEach((chunk) => assert.ok(chunk.length * 4 * 61 <= 10000));
  assert.equal(chunks.reduce((acc, c) => acc + c.length, 0), 150);
});

test('chunkPoints keeps a full Alps request in a single chunk under the real cap', () => {
  const points = [];
  for (let i = 0; i < 150; i++) points.push({ lat: 46 + i * 0.01, lon: 7 });
  const chunks = geosphere.chunkPoints(points, 4, 61);
  assert.equal(chunks.length, 1);
});

test('parseTimeseries keeps reference_time, timestamps and per-parameter data', () => {
  const parsed = geosphere.parseTimeseries(payload([{ lat: 46, lon: 7 }]), [{ lat: 46, lon: 7 }]);
  assert.equal(parsed.referenceTime, '2026-12-15T00:00:00+00:00');
  assert.equal(parsed.series.length, 1);
  assert.deepEqual(parsed.series[0].params.sf, [1.5, 0.5]);
  assert.deepEqual(parsed.series[0].gridPoint, { lat: 46, lon: 7 });
});

test('parseTimeseries fails loudly on a shape change (forecast mode is prerelease)', () => {
  assert.throws(() => geosphere.parseTimeseries({ features: [] }, []), /missing timestamps/);
});

test('indexByCoord keys series by requested coordinate, not by array order', () => {
  const points = [{ lat: 46, lon: 7 }, { lat: 47, lon: 10 }];
  const parsed = geosphere.parseTimeseries(payload(points), points);
  const reversed = geosphere.indexByCoord([parsed.series[1], parsed.series[0]]);
  assert.ok(reversed['46,7']);
  assert.ok(reversed['47,10']);
});

test('fetchTimeseries merges chunks and sums datapoints', () => {
  const calls = [];
  const http = {
    send(config) {
      calls.push(config.url);
      const match = config.url.match(/lat_lon=/g) || [];
      const points = [];
      for (let i = 0; i < match.length; i++) points.push({ lat: 46 + i, lon: 7 });
      return { statusCode: 200, json: payload(points) };
    },
  };
  const res = geosphere.fetchTimeseries(http, {
    resourceId: 'nwp-v2-1h-1km',
    mode: 'forecast',
    parameters: ['sf', 'snowlmt'],
    points: [{ lat: 46, lon: 7 }, { lat: 47, lon: 7 }],
  });
  assert.equal(calls.length, 1);
  assert.equal(res.series.length, 2);
  assert.equal(res.datapointCount, 8);
  assert.equal(res.errors.length, 0);
});

test('fetchTimeseries treats a 400 outside-bounds as expected missing data, not a crash', () => {
  const http = {
    send() {
      return {
        statusCode: 400,
        json: null,
        raw: '{"detail":"Requested point 46.0,7.0 is outside of dataset bounds!"}',
      };
    },
  };
  const res = geosphere.fetchTimeseries(http, {
    resourceId: 'snowgrid_cl-v2-1d-1km',
    mode: 'historical',
    parameters: ['SD'],
    points: [{ lat: 46, lon: 7 }],
  });
  assert.equal(res.series.length, 0);
  assert.equal(res.errors[0].code, 'outside_bounds');
});

test('fetchTimeseries throws on rate limiting so the cron run is visibly red', () => {
  const http = { send: () => ({ statusCode: 429, raw: 'slow down' }) };
  assert.throws(
    () => geosphere.fetchTimeseries(http, {
      resourceId: 'nwp-v2-1h-1km',
      mode: 'forecast',
      parameters: ['sf'],
      points: [{ lat: 46, lon: 7 }],
    }),
    (error) => error.code === 'rate_limited'
  );
});

test('fetchTimeseries records a network failure per chunk and keeps going', () => {
  const http = {
    send() {
      throw new Error('dial tcp: timeout');
    },
  };
  const res = geosphere.fetchTimeseries(http, {
    resourceId: 'nwp-v2-1h-1km',
    mode: 'forecast',
    parameters: ['sf'],
    points: [{ lat: 46, lon: 7 }],
  });
  assert.equal(res.errors[0].code, 'network');
});

test('mergeParams prefers the deterministic parameter over the ensemble one', () => {
  const base = { timestamps: ['t'], params: { sf: [1] } };
  const extra = { timestamps: ['t'], params: { sf: [9], sf_p50: [3] } };
  const merged = geosphere.mergeParams(base, extra);
  assert.deepEqual(merged.params.sf, [1]);
  assert.deepEqual(merged.params.sf_p50, [3]);
});
