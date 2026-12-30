// Ranking domain tests. Pure functions over synthetic fixtures — no PocketBase, no network.
// Run: docker compose run --rm test  (or: node --test from app/)

const test = require('node:test');
const assert = require('node:assert/strict');

const ranking = require('../pb_hooks/lib/ranking.js');

const RESORT = { id: 'r1', name: 'Testville', baseM: 1500, peakM: 2800 };

/** Build a series of `steps` hourly values, with optional null injections. */
function series(params, steps) {
  const timestamps = [];
  for (let i = 0; i < steps; i++) timestamps.push(new Date(Date.UTC(2026, 11, 15, i)).toISOString());
  return { timestamps: timestamps, params: params };
}

function flat(value, steps) {
  const out = [];
  for (let i = 0; i < steps; i++) out.push(value);
  return out;
}

test('sumSteps ignores nulls but reports them', () => {
  const agg = ranking.sumSteps([1, null, 2, undefined, 3, NaN], 6);
  assert.equal(agg.sum, 6);
  assert.equal(agg.used, 3);
  assert.equal(agg.missing, 3);
  assert.equal(agg.steps, 6);
});

test('sumSteps stops at the requested step count, not the series length', () => {
  const agg = ranking.sumSteps(flat(1, 61), 24);
  assert.equal(agg.sum, 24);
  assert.equal(agg.steps, 24);
});

test('snowDepthCm converts water equivalent at the documented default', () => {
  assert.equal(ranking.snowDepthCm(10), 10);
  assert.equal(ranking.snowDepthCm(10, 1.2), 12);
  assert.equal(ranking.snowDepthCm(null), null);
});

test('slrForTemp is clamped so a marginal storm cannot read as powder', () => {
  assert.equal(ranking.slrForTemp(0), 1);
  assert.equal(ranking.slrForTemp(-10), 1.5);
  assert.equal(ranking.slrForTemp(10), 0.7);
  assert.equal(ranking.slrForTemp(null), 1);
});

test('snowLineFactor: base well below the snow line scores zero', () => {
  const wet = ranking.snowLineFactor(1200, 2400, 200);
  assert.equal(wet.ratio, 0);
  assert.equal(wet.baseM, 1200);
});

test('snowLineFactor: base at the snow line is in the muddle, not at the top', () => {
  const meh = ranking.snowLineFactor(2000, 2000, 200);
  assert.ok(meh.ratio > 0.1 && meh.ratio < 0.8, 'ratio ' + meh.ratio);
});

test('snowLineFactor: base above the margin scores full marks', () => {
  const good = ranking.snowLineFactor(1500, 1200, 200);
  assert.equal(good.ratio, 1);
});

test('ensembleBand returns nulls when the ensemble run is missing (D6)', () => {
  const band = ranking.ensembleBand(null, 48, 1);
  assert.equal(band.available, false);
  assert.equal(band.p50Cm, null);
});

test('ensembleBand sums the cm percentiles as they come, without a second conversion', () => {
  const ens = series({ sf_cm_p10: flat(1, 61), sf_cm_p50: flat(2, 61), sf_cm_p90: flat(5, 61) }, 61);
  const band = ranking.ensembleBand(ens, 24);
  assert.equal(band.available, true);
  assert.equal(band.p50Cm, 48);
  assert.equal(band.p90Cm, 120);
});

test('ensembleBand ignores an mm-named ensemble instead of reading it as cm', () => {
  const ens = series({ sf_p10: flat(1, 61), sf_p50: flat(2, 61), sf_p90: flat(5, 61) }, 61);
  assert.equal(ranking.ensembleBand(ens, 24).available, false);
});

test('hourlySnowCm converts every hour at its own temperature', () => {
  const cm = ranking.hourlySnowCm([1, 1, 1, null], [-10, 0, 10, -10]);
  assert.deepEqual(cm, [1.5, 1, 0.7, null]);
  assert.deepEqual(ranking.hourlySnowCm([1, 1], [-10, 10], 1.2), [1.2, 1.2]);
  // no temperature: the documented default ratio, not a guess
  assert.deepEqual(ranking.hourlySnowCm([2], [null]), [2]);
});

test('rankResort windows are the sum of the hourly cm, hour by hour', () => {
  // 1 mm/h, cold for the first day (slr 1.5) and mild afterwards (slr 0.7)
  const t2 = flat(-10, 24).concat(flat(10, 48));
  const forecast = series({ sf: flat(1, 72), snowlmt: flat(1000, 72), '2t': t2 }, 72);
  const cm = ranking.hourlySnowCm(forecast.params.sf, t2);
  const sum = (n) => Math.round(cm.slice(0, n).reduce((a, b) => a + b, 0) * 10) / 10;
  const out = ranking.rankResort({ resort: RESORT, forecast: forecast });
  assert.equal(out.snow24Cm, sum(24));
  assert.equal(out.snow48Cm, sum(48));
  assert.equal(out.snowFullCm, sum(72));
  assert.equal(out.snow24Cm, 36);
  assert.equal(out.snow48Cm, 36 + 16.8);
  assert.equal(out.factors.windows.next48h.waterMm, 48);
});

test('rankResort reports slr as the effective 2-day ratio', () => {
  const t2 = flat(-10, 24).concat(flat(10, 48));
  const out = ranking.rankResort({
    resort: RESORT,
    forecast: series({ sf: flat(1, 72), snowlmt: flat(1000, 72), '2t': t2 }, 72),
  });
  assert.equal(out.slr, Math.round((out.snow48Cm / out.factors.windows.next48h.waterMm) * 100) / 100);
  assert.equal(out.slr, 1.1);
});

test('rankResort falls back to the mean-temperature ratio when nothing snows', () => {
  const out = ranking.rankResort({
    resort: RESORT,
    forecast: series({ sf: flat(0, 48), snowlmt: flat(1000, 48), '2t': flat(-4, 48) }, 48),
  });
  assert.equal(out.snow48Cm, 0);
  assert.equal(out.slr, ranking.slrForTemp(-4));
});

test('rankResort scores the snow targets against cm, not water', () => {
  const cold = ranking.rankResort({
    resort: RESORT,
    forecast: series({ sf: flat(0.5, 48), snowlmt: flat(600, 48), '2t': flat(-10, 48) }, 48),
  });
  const mild = ranking.rankResort({
    resort: RESORT,
    forecast: series({ sf: flat(0.5, 48), snowlmt: flat(600, 48), '2t': flat(10, 48) }, 48),
  });
  const ratio = (row, key) => row.factors.contributions.filter((c) => c.key === key)[0].ratio;
  // same water, colder air: 18 cm vs 8.4 cm against a 20 cm target
  assert.equal(ratio(cold, 'snow24'), 0.9);
  assert.equal(ratio(mild, 'snow24'), 0.42);
});

test('rankResort produces the four windows over the right horizons', () => {
  const forecast = series(
    { sf: flat(1, 61), snowlmt: flat(1000, 61), '2t': flat(-2, 61), '10fg': flat(10, 61) },
    61
  );
  const out = ranking.rankResort({
    resort: RESORT,
    forecast: forecast,
    ensemble: null,
    referenceTime: '2026-12-15T00:00:00+00:00',
    nowIso: '2026-12-15T01:00:00+00:00',
  });
  assert.equal(out.factors.windows.next24h.waterMm, 24);
  assert.equal(out.factors.windows.next48h.waterMm, 48);
  assert.equal(out.factors.windows.fullRun.waterMm, 61);
  assert.equal(out.factors.windows.fullRun.horizonHours, 61);
  // 1 mm/h at -2 C: slr 1.1, so 24 mm over 24 h is ~26.4 cm
  assert.equal(out.snow24Cm, 26.4);
  assert.equal(out.slr, 1.1);
});

test('rankResort keeps every factor and its weight in the output (D2 explainability)', () => {
  const out = ranking.rankResort({
    resort: RESORT,
    forecast: series({ sf: flat(0, 61), snowlmt: flat(900, 61), '2t': flat(-3, 61) }, 61),
  });
  const keys = out.factors.contributions.map((c) => c.key);
  assert.deepEqual(keys, ['snow24', 'snow48', 'snowLine', 'wind', 'confidence']);
  const weightSum = out.factors.contributions.reduce((acc, c) => acc + c.weight, 0);
  assert.ok(Math.abs(weightSum - 1) < 1e-9, 'weights sum to 1, got ' + weightSum);
  out.factors.contributions.forEach((c) => {
    assert.equal(typeof c.note, 'string');
    assert.ok(c.note.length > 0);
    assert.ok(c.contribution <= c.weight + 1e-9);
  });
});

test('windFactor: calm air is full credit, a storm is zero, linear between', () => {
  assert.equal(ranking.windFactor(flat(5, 24), flat(2, 24)).ratio, 1);
  assert.equal(ranking.windFactor(flat(25, 24), flat(15, 24)).ratio, 0);
  // half way on both scales: gusts 14 m/s (8-20), sustained 8 m/s (4-12)
  const half = ranking.windFactor(flat(14, 24), flat(8, 24));
  assert.equal(half.gustRatio, 0.5);
  assert.equal(half.sustainedRatio, 0.5);
  assert.equal(half.ratio, 0.5);
});

test('windFactor: the worse of sustained wind and gusts wins', () => {
  // calm gusts, storm-force sustained wind: the sustained side caps the factor
  const wind = ranking.windFactor(flat(5, 24), flat(12, 24));
  assert.equal(wind.gustRatio, 1);
  assert.equal(wind.sustainedRatio, 0);
  assert.equal(wind.ratio, 0);
  // one calm hour does not hide a windy afternoon: the peak over 24 h is what counts
  const gusts = flat(5, 24);
  gusts[10] = 20;
  assert.equal(ranking.windFactor(gusts, flat(2, 24)).ratio, 0);
});

test('windFactor: direction comes from the windiest hour (peak gust, else peak sustained)', () => {
  const gusts = flat(5, 24);
  const dirs = flat(270, 24);
  gusts[7] = 18;
  dirs[7] = 315;
  const gusty = ranking.windFactor(gusts, flat(2, 24), dirs);
  assert.equal(gusty.directionDeg, 315);
  assert.equal(gusty.gustMs, 18);
  // no gust data: fall back to the peak sustained hour, and normalise negative degrees
  const wind = flat(3, 24);
  const wdirs = flat(90, 24);
  wind[3] = 11;
  wdirs[3] = -45;
  assert.equal(ranking.windFactor([], wind, wdirs).directionDeg, 315);
  assert.equal(ranking.windFactor(flat(5, 24), flat(2, 24)).directionDeg, null);
});

test('windFactor reports missing wind as neutral, not as calm', () => {
  const none = ranking.windFactor([], []);
  assert.equal(none.available, false);
  assert.equal(none.ratio, 1);
  assert.equal(none.gustMs, null);
  const out = ranking.rankResort({
    resort: RESORT,
    forecast: series({ sf: flat(0, 61), snowlmt: flat(900, 61), '2t': flat(-3, 61) }, 61),
  });
  assert.equal(out.factors.wind.available, false);
  assert.equal(out.factors.missing.wind, 'no wind data');
});

test('rankResort: a windy resort ranks below a calm one with the same snow', () => {
  const forecast = (gust) => series(
    { sf: flat(1, 48), snowlmt: flat(900, 48), '2t': flat(-5, 48), ws: flat(gust / 2, 48),
      wdir: flat(225, 48), '10fg': flat(gust, 48) },
    48
  );
  const calm = ranking.rankResort({ resort: RESORT, forecast: forecast(6) });
  const windy = ranking.rankResort({ resort: RESORT, forecast: forecast(22) });
  assert.equal(calm.windGustMs, 6);
  assert.equal(windy.windGustMs, 22);
  assert.equal(windy.windSpeedMs, 11);
  assert.equal(windy.windDirDeg, 225);
  assert.equal(windy.factors.wind.directionDeg, 225);
  assert.ok(calm.score > windy.score, 'calm ' + calm.score + ' vs windy ' + windy.score);
  // the snow terms are identical; the whole gap is the wind weight (15 points)
  assert.equal(Math.round((calm.score - windy.score) * 10) / 10, 15);
});

test('rankResort flags a stale forecast past the documented window (D6)', () => {
  const out = ranking.rankResort({
    resort: RESORT,
    forecast: series({ sf: flat(0, 61), snowlmt: flat(1200, 61), '2t': flat(0, 61) }, 61),
    referenceTime: '2026-12-15T00:00:00+00:00',
    nowIso: '2026-12-15T09:00:00+00:00',
  });
  assert.equal(out.stale, true);
  assert.equal(out.staleHours, 9);
});

test('rankResort marks missing ensemble explicitly instead of inventing spread', () => {
  const out = ranking.rankResort({
    resort: RESORT,
    forecast: series({ sf: flat(2, 61), snowlmt: flat(1200, 61), '2t': flat(-1, 61) }, 61),
    ensemble: null,
  });
  assert.equal(out.p50Cm, null);
  assert.equal(out.confidence, 'unknown');
  assert.equal(out.factors.missing.ensemble, 'no spread available');
});

test('rankAll sorts by score and assigns positions', () => {
  const wet = { id: 'a', name: 'Rain', baseM: 900, peakM: 1200 };
  const dry = { id: 'b', name: 'Powder', baseM: 2200, peakM: 3000 };
  const forecastFor = (sfPerHour, snowLine) =>
    series({ sf: flat(sfPerHour, 61), snowlmt: flat(snowLine, 61), '2t': flat(-5, 61) }, 61);

  const rows = ranking.rankAll([
    { resort: wet, forecast: forecastFor(0.2, 2400) },
    { resort: dry, forecast: forecastFor(3, 900) },
  ]);
  assert.equal(rows[0].resortName, 'Powder');
  assert.equal(rows[0].position, 1);
  assert.equal(rows[1].position, 2);
});

test('mergeConfig overrides weights without dropping the rest', () => {
  const cfg = ranking.mergeConfig({ weights: { snow24: 0.5 } });
  assert.equal(cfg.weights.snow24, 0.5);
  assert.equal(cfg.weights.confidence, ranking.DEFAULTS.weights.confidence);
  assert.equal(cfg.weights.access, undefined);
  assert.equal(cfg.targets.snow24Cm, ranking.DEFAULTS.targets.snow24Cm);
});
