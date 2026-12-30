// The hourly series stored per run x resort. The contract that matters: the bars the
// chart draws add up to the numbers the row shows. Offline, no PocketBase.

const test = require('node:test');
const assert = require('node:assert/strict');

const om = require('../pb_hooks/lib/openmeteo.js');
const ranking = require('../pb_hooks/lib/ranking.js');
const collector = require('../pb_hooks/lib/collector.js');

const POINT = { lat: 46.1, lon: 7.2 };
const CFG = { model: 'italia_meteo_arpae_icon_2i', fallback: 'icon_seamless', ensembleModel: 'icon_d2' };

function hours(n, fn) {
  const out = [];
  for (let i = 0; i < n; i++) out.push(fn(i));
  return out;
}

function times(n) {
  const out = [];
  for (let i = 0; i < n; i++) out.push(new Date(Date.UTC(2026, 11, 21, 14 + i)).toISOString().slice(0, 16));
  return out;
}

/** A national model covering `national` hours, with the fallback covering all 72. */
function forecastSeries(national) {
  const payload = {
    latitude: POINT.lat,
    longitude: POINT.lon,
    elevation: 1800,
    hourly: {
      time: times(72),
      snowfall_water_equivalent_italia_meteo_arpae_icon_2i: hours(72, (i) => (i < national ? (i % 3) * 0.5 : null)),
      snowfall_water_equivalent_icon_seamless: hours(72, () => 0.4),
      precipitation_italia_meteo_arpae_icon_2i: hours(72, (i) => (i < national ? (i % 3) * 0.5 + 0.2 : null)),
      precipitation_icon_seamless: hours(72, () => 0.9),
      snowfall_height_italia_meteo_arpae_icon_2i: hours(72, (i) => (i < national ? 1500 + i : null)),
      snowfall_height_icon_seamless: hours(72, () => 1700),
      temperature_2m_italia_meteo_arpae_icon_2i: hours(72, (i) => (i < national ? -8 + (i % 24) * 0.5 : null)),
      temperature_2m_icon_seamless: hours(72, () => 1),
      wind_speed_10m_italia_meteo_arpae_icon_2i: hours(72, (i) => (i < national ? 2 + (i % 5) : null)),
      wind_speed_10m_icon_seamless: hours(72, () => 6),
      wind_direction_10m_italia_meteo_arpae_icon_2i: hours(72, (i) => (i < national ? 270 : null)),
      wind_direction_10m_icon_seamless: hours(72, () => 180),
      wind_gusts_10m_italia_meteo_arpae_icon_2i: hours(72, (i) => (i < national ? 5 + (i % 7) : null)),
      wind_gusts_10m_icon_seamless: hours(72, () => 12),
    },
  };
  return om.parseForecast(payload, [POINT], ['italia_meteo_arpae_icon_2i', 'icon_seamless'])[0];
}

function ensembleSeries() {
  const payload = {
    latitude: POINT.lat,
    longitude: POINT.lon,
    hourly: {
      time: times(48),
      snowfall_water_equivalent: hours(48, (i) => (i % 2) * 0.3),
      temperature_2m: hours(48, () => -6),
      snowfall_water_equivalent_member01: hours(48, (i) => (i % 4) * 0.5),
      temperature_2m_member01: hours(48, () => -1),
    },
  };
  return om.parseEnsemble(payload, [POINT], ranking.slrForTemp)[0];
}

function sum(values, n) {
  let total = 0;
  for (let i = 0; i < n; i++) total += values[i] || 0;
  return Math.round(total * 10) / 10;
}

test('every stored column is exactly 72 hours long, nulls past the horizon', () => {
  const base = forecastSeries(72);
  const stored = collector.buildSeriesHours(ranking, base, null, CFG);
  ['sf_mm', 'slr', 'snow_cm', 'rain_mm', 'snowlmt_m', 't2m_c', 'wind_ms', 'wdir_deg', 'gust_ms'].forEach((key) => {
    assert.equal(stored[key].length, 72, key);
  });
  Object.keys(stored.filled).forEach((key) => assert.equal(stored.filled[key].length, 72, key));
  assert.equal(stored.model, CFG.model);
  assert.equal(stored.fallback, CFG.fallback);
  assert.equal(stored.ens, null, 'no ensemble means no band, not a fake one');

  // a series shorter than 72 h is padded with nulls, never with zeros
  const short = collector.buildSeriesHours(ranking, {
    params: { sf: [1, 2], '2t': [-5, -5], rain: [0, 0], snowlmt: [1000, 1000], ws: [3, 3], wdir: [270, 270], '10fg': [4, 4] },
    timestamps: ['2026-12-21T14:00:00Z'],
  }, null, CFG);
  assert.equal(short.sf_mm.length, 72);
  assert.equal(short.sf_mm[2], null);
  assert.equal(short.snow_cm[2], null);
  assert.equal(short.slr[2], null);
});

test('the stored hourly snow adds up to the row numbers', () => {
  const base = forecastSeries(72);
  const row = ranking.rankResort({ resort: { id: 'r', name: 'T', baseM: 1600, peakM: 2600 }, forecast: base });
  const stored = collector.buildSeriesHours(ranking, base, null, CFG);
  assert.equal(sum(stored.snow_cm, 24), row.snow24Cm);
  assert.equal(sum(stored.snow_cm, 48), row.snow48Cm);
  assert.equal(sum(stored.snow_cm, 72), row.snowFullCm);
  assert.ok(row.snow24Cm > 0);
  // and each bar is its own hour's water times its own hour's ratio
  for (let i = 0; i < 72; i++) {
    assert.equal(stored.snow_cm[i], Math.round(stored.sf_mm[i] * stored.slr[i] * 100) / 100, 'hour ' + i);
  }
});

test('fallback-filled hours are marked per hour, not only counted', () => {
  const base = forecastSeries(70); // ICON-2I stops 2 h early, like the real model
  const stored = collector.buildSeriesHours(ranking, base, null, CFG);
  assert.deepEqual(stored.filled.sf.slice(0, 70), hours(70, () => 0));
  assert.deepEqual(stored.filled.sf.slice(70), [1, 1]);
  assert.equal(stored.sf_mm[70], 0.4, 'the filled hour carries the fallback value');
  assert.equal(base.filledFromFallback.sf, 2, 'the per-row count still matches');
});

test('rain is the liquid part of precipitation, per hour', () => {
  const base = forecastSeries(72);
  const stored = collector.buildSeriesHours(ranking, base, null, CFG);
  for (let i = 0; i < 72; i++) {
    assert.ok(stored.rain_mm[i] >= 0, 'hour ' + i);
    assert.equal(stored.rain_mm[i], Math.round((0.2) * 100) / 100);
  }
});

test('the ensemble band is stored cumulative, in cm, for 48 h', () => {
  const stored = collector.buildSeriesHours(ranking, forecastSeries(72), ensembleSeries(), CFG);
  assert.equal(stored.ens.model, 'icon_d2');
  assert.equal(stored.ens.members, 2);
  ['p10_cm', 'p50_cm', 'p90_cm'].forEach((key) => {
    const band = stored.ens[key];
    assert.equal(band.length, 48, key);
    for (let i = 1; i < band.length; i++) assert.ok(band[i] >= band[i - 1], key + ' must not decrease');
  });
  for (let i = 0; i < 48; i++) assert.ok(stored.ens.p90_cm[i] >= stored.ens.p10_cm[i]);
  // the running total equals the band the ranking reports over the same window
  const band = ranking.ensembleBand(ensembleSeries(), 48);
  assert.equal(Math.round(stored.ens.p50_cm[47] * 10) / 10, band.p50Cm);
});

test('cumulative stops at the first unknown hour instead of flattening the line', () => {
  assert.deepEqual(collector.cumulative([1, 2, null, 4], 5), [1, 3, null, null, null]);
  assert.deepEqual(collector.cumulative([], 3), [null, null, null]);
});
