// Pure ranking domain. No PocketBase, no network, no clock: everything is an argument.
// Loaded two ways: require() from pb_hooks (goja) and require() from test/ (node --test).
// Keep to syntax goja handles: const/let, arrows, map/filter/reduce, template strings.
// Do not use: fetch, async, setTimeout, flat/flatMap, Object.fromEntries, optional chaining.

/** @typedef {{timestamps: string[], params: Record<string, (number|null)[]>}} Series */

const DEFAULTS = {
  // cm of snow per mm water equivalent (D3). Explicit, never hidden.
  slr: 1.0,
  // seconds the forecast may lag reality before rows are flagged stale (D6).
  staleAfterHours: 6,
  // metres below the snow line where the base is assumed wet (see snow-forecast-metrics).
  snowLineMargin: 200,
  // No access/drive factor: drive times were unverified estimates, so they were removed
  // from the ranking entirely. The remaining weights are renormalized to sum to 1.
  // Wind (powder keeps on the slope, not in the air) takes 15% out of the snow weights.
  weights: {
    snow24: 0.32,
    snow48: 0.25,
    snowLine: 0.20,
    wind: 0.15,
    confidence: 0.08,
  },
  targets: {
    snow24Cm: 20,
    snow48Cm: 35,
  },
  // Wind kills powder: sustained wind drifts and packs the snow, gusts close lifts and
  // slab the lee slopes. Full credit at or below the calm value, zero at or above the
  // strong one, linear between, over the peaks of the next `steps` hours. 4 m/s sustained
  // (~14 km/h) and 8 m/s gusts (~29 km/h) are a breeze; 12 m/s (~43 km/h) and 20 m/s
  // (~72 km/h) are a storm. The factor takes whichever of the two is worse.
  wind: {
    steps: 24,
    calmSustainedMs: 4,
    strongSustainedMs: 12,
    calmGustMs: 8,
    strongGustMs: 20,
  },
};

/**
 * Sum the first `steps` values, skipping nulls but reporting how many were skipped.
 * @returns {{sum: number, used: number, missing: number, steps: number}}
 */
function sumSteps(values, steps) {
  const limit = Math.min(steps, values.length);
  let sum = 0;
  let used = 0;
  let missing = 0;
  for (let i = 0; i < limit; i++) {
    const v = values[i];
    if (v === null || v === undefined || isNaN(v)) {
      missing++;
      continue;
    }
    sum += v;
    used++;
  }
  return { sum: sum, used: used, missing: missing, steps: limit };
}

/** Water equivalent (mm) -> snow depth (cm) at an explicit snow-to-liquid ratio. */
function snowDepthCm(waterMm, slr) {
  if (waterMm === null || waterMm === undefined || isNaN(waterMm)) return null;
  return round1(waterMm * (slr === undefined ? DEFAULTS.slr : slr));
}

/**
 * Hourly water equivalent -> hourly snow depth, each hour at its own temperature-derived
 * ratio. Every window below sums these values, so a row number is exactly the sum of the
 * bars the chart draws for the same hours. Rounded to 0.01 cm here, once, so the stored
 * series and the windows cannot drift apart.
 *
 * @param {(number|null)[]} sf      mm of water per hour
 * @param {(number|null)[]} [t2]    degC per hour; a null hour uses DEFAULTS.slr
 * @param {number} [slrOverride]    fixed ratio for every hour (tests, manual overrides)
 * @returns {(number|null)[]} cm per hour, null where sf is unknown
 */
function hourlySnowCm(sf, t2, slrOverride) {
  const fixed = slrOverride === undefined || slrOverride === null ? null : slrOverride;
  const out = [];
  const values = sf || [];
  for (let i = 0; i < values.length; i++) {
    const mm = values[i];
    if (mm === null || mm === undefined || isNaN(mm)) {
      out.push(null);
      continue;
    }
    out.push(round2(mm * (fixed === null ? slrForTemp(t2 ? t2[i] : null) : fixed)));
  }
  return out;
}

/**
 * Temperature-aware SLR, clamped so it can never turn a marginal storm into a powder day.
 * Still returned as a number, still shown in the UI as the assumption used.
 */
function slrForTemp(t2m) {
  if (t2m === null || t2m === undefined || isNaN(t2m)) return DEFAULTS.slr;
  // 1.0 at 0 C, +0.05 per degree below, -0.05 per degree above, clamped to [0.7, 1.5].
  const raw = 1.0 - t2m * 0.05;
  return round2(Math.max(0.7, Math.min(1.5, raw)));
}

/** Mean of the first `steps` non-null values, or null when nothing is usable. */
function meanSteps(values, steps) {
  const agg = sumSteps(values, steps);
  if (agg.used === 0) return null;
  return agg.sum / agg.used;
}

/** Highest non-null value in the first `steps` hours and its index, or null when none. */
function peakStepsAt(values, steps) {
  if (!values) return { value: null, index: -1 };
  const limit = Math.min(steps, values.length);
  let peak = null;
  let at = -1;
  for (let i = 0; i < limit; i++) {
    const v = values[i];
    if (v === null || v === undefined || isNaN(v)) continue;
    if (peak === null || v > peak) { peak = v; at = i; }
  }
  return { value: peak, index: at };
}

/** Highest non-null value in the first `steps` hours, or null when nothing is usable. */
function peakSteps(values, steps) {
  return peakStepsAt(values, steps).value;
}

/** 1 at or below calm, 0 at or above strong, linear between; null when the peak is unknown. */
function windRatio(peakMs, calmMs, strongMs) {
  if (peakMs === null) return null;
  return round3(clamp01((strongMs - peakMs) / (strongMs - calmMs)));
}

/**
 * Wind penalty factor: the worse of peak sustained wind and peak gust over the window.
 * Missing wind data does not penalise the row (ratio 1) but is reported as null, so the
 * UI can say the factor was not based on anything instead of inventing calm air.
 * @param {(number|null)[]} gusts  m/s, 10 m gusts
 * @param {(number|null)[]} wind   m/s, 10 m sustained wind
 * @param {(number|null)[]} [dirs] degrees the wind blows from, hourly
 */
function windFactor(gusts, wind, dirs, cfg) {
  const c = cfg || DEFAULTS.wind;
  const gustPeak = peakStepsAt(gusts, c.steps);
  const windPeak = peakStepsAt(wind, c.steps);
  const gustMs = gustPeak.value;
  const sustainedMs = windPeak.value;
  const gustRatio = windRatio(gustMs, c.calmGustMs, c.strongGustMs);
  const sustainedRatio = windRatio(sustainedMs, c.calmSustainedMs, c.strongSustainedMs);
  let ratio = 1;
  if (gustRatio !== null && sustainedRatio !== null) ratio = Math.min(gustRatio, sustainedRatio);
  else if (gustRatio !== null) ratio = gustRatio;
  else if (sustainedRatio !== null) ratio = sustainedRatio;
  // Direction at the windiest hour (peak gust, else peak sustained): the arrow in the
  // row describes the moment the factor penalises, not an average that hides the storm.
  const at = gustPeak.index !== -1 ? gustPeak.index : windPeak.index;
  let directionDeg = null;
  if (at !== -1 && dirs && dirs[at] !== null && dirs[at] !== undefined && !isNaN(dirs[at])) {
    directionDeg = Math.round(((Number(dirs[at]) % 360) + 360) % 360);
  }
  return {
    steps: c.steps,
    sustainedMs: sustainedMs === null ? null : round1(sustainedMs),
    gustMs: gustMs === null ? null : round1(gustMs),
    directionDeg: directionDeg,
    sustainedRatio: sustainedRatio,
    gustRatio: gustRatio,
    ratio: round3(ratio),
    calmSustainedMs: c.calmSustainedMs,
    strongSustainedMs: c.strongSustainedMs,
    calmGustMs: c.calmGustMs,
    strongGustMs: c.strongGustMs,
    available: gustRatio !== null || sustainedRatio !== null,
  };
}

function windNote(w) {
  if (!w.available) return 'no wind data';
  const parts = [];
  if (w.sustainedMs !== null) parts.push('wind ' + w.sustainedMs + ' m/s');
  if (w.gustMs !== null) parts.push('gusts ' + w.gustMs + ' m/s');
  return 'peak ' + parts.join(', ') + ' over next ' + w.steps + ' h';
}

/** Difference between resort base altitude and the mean snow line over the window. */
function snowLineFactor(baseM, snowLineMeanM, margin) {
  if (snowLineMeanM === null || snowLineMeanM === undefined) return null;
  const m = margin === undefined ? DEFAULTS.snowLineMargin : margin;
  // A base at the modelled snow line is marginal, not perfect: full credit only once the
  // base sits `margin` metres above the line, zero once it is 400 m below it.
  const gap = baseM - snowLineMeanM;
  const scaled = (gap + 400) / (400 + m);
  return { baseM: baseM, snowLineM: Math.round(snowLineMeanM), gapM: Math.round(gap), ratio: round3(clamp01(scaled)) };
}

function clamp01(x) {
  if (isNaN(x)) return 0;
  return Math.max(0, Math.min(1, x));
}

function round1(x) {
  return Math.round(x * 10) / 10;
}

function round2(x) {
  return Math.round(x * 100) / 100;
}

function round3(x) {
  return Math.round(x * 1000) / 1000;
}

function hoursBetween(aIso, bIso) {
  const a = new Date(aIso).getTime();
  const b = new Date(bIso).getTime();
  if (isNaN(a) || isNaN(b)) return null;
  return (b - a) / 3600000;
}

/**
 * Compute the four windows and the per-factor explanation for one resort.
 *
 * @param {object} input
 * @param {object} input.resort     {id, name, baseM, peakM}
 * @param {Series} input.forecast   hourly series: sf (mm), snowlmt (m), 2t (C), 10fg (m/s)
 * @param {Series|null} input.ensemble  optional sf_p10/p50/p90 + snowlmt_p10/p50/p90
 * @param {number} [input.slr]      override for the water->snow conversion
 * @param {string} [input.nowIso]   clock injection, for tests
 * @param {string} [input.referenceTime] forecast run time from the payload
 * @param {object} [input.config]   weights/targets overrides
 */
function rankResort(input) {
  const cfg = mergeConfig(input.config);
  const resort = input.resort;
  const fc = input.forecast;
  const slr = input.slr === undefined || input.slr === null ? cfg.slr : input.slr;

  const sf = fc.params.sf || [];
  const snowlmt = fc.params.snowlmt || [];
  const t2 = fc.params['2t'] || [];
  const gusts = fc.params['10fg'] || [];
  const wind = fc.params.ws || [];
  const wdir = fc.params.wdir || [];

  // One ratio per hour, then sum: a cold night and a mild afternoon no longer share one
  // resort-wide ratio, and the windows equal the sum of the chart's hourly bars.
  const override = input.slr === undefined || input.slr === null ? null : slr;
  const cmHourly = hourlySnowCm(sf, t2, override);

  const w24 = sumSteps(sf, 24);
  const w48 = sumSteps(sf, 48);
  const wFull = sumSteps(sf, sf.length);
  const c24 = sumSteps(cmHourly, 24);
  const c48 = sumSteps(cmHourly, 48);
  const cFull = sumSteps(cmHourly, cmHourly.length);
  const snowlmtMean = meanSteps(snowlmt, 48);
  const t2Mean = meanSteps(t2, 24);

  // What the hourly ratios came to over 2 days. With nothing to weight, fall back to the
  // ratio of the mean next-day temperature so the row still states an assumption.
  const effSlr = w48.sum > 0
    ? round2(c48.sum / w48.sum)
    : (override === null ? slrForTemp(t2Mean) : override);

  const forecast24 = {
    label: 'next24h',
    waterMm: round1(w24.sum),
    cm: round1(c24.sum),
    usedSteps: w24.used,
    missingSteps: w24.missing,
  };
  const forecast48 = {
    label: 'next48h',
    waterMm: round1(w48.sum),
    cm: round1(c48.sum),
    usedSteps: w48.used,
    missingSteps: w48.missing,
  };
  const forecastFull = {
    label: 'fullRun',
    waterMm: round1(wFull.sum),
    cm: round1(cFull.sum),
    usedSteps: wFull.used,
    missingSteps: wFull.missing,
    horizonHours: sf.length,
  };

  const band = ensembleBand(input.ensemble, 48);

  const line = snowLineFactor(resort.baseM, snowlmtMean, cfg.snowLineMargin);

  const confidence = confidenceFrom(band, w48.missing, forecast24.missing);

  const windF = windFactor(gusts, wind, wdir, cfg.wind);

  const factors = [
    factor('snow24', 'fresh snow, next day', clamp01(c24.sum / cfg.targets.snow24Cm), cfg.weights.snow24,
      `${forecast24.cm} cm at slr ${effSlr}`),
    factor('snow48', 'fresh snow, next 2 days', clamp01(c48.sum / cfg.targets.snow48Cm), cfg.weights.snow48,
      `${forecast48.cm} cm at slr ${effSlr}`),
    factor('snowLine', 'base above snow line', line === null ? 0 : line.ratio, cfg.weights.snowLine,
      line === null ? 'no snow-line data' : `snow line ${Math.round(snowlmtMean)} m vs base ${resort.baseM} m (gap ${line.gapM} m)`),
    factor('wind', 'calm wind', windF.ratio, cfg.weights.wind, windNote(windF)),
    factor('confidence', 'forecast agreement', confidence.ratio, cfg.weights.confidence, confidence.note),
  ];

  let score = 0;
  for (let i = 0; i < factors.length; i++) score += factors[i].contribution;

  const staleness = input.referenceTime && input.nowIso
    ? hoursBetween(input.referenceTime, input.nowIso)
    : null;

  return {
    resortId: resort.id,
    resortName: resort.name,
    score: round1(score * 100),
    snow24Cm: forecast24.cm,
    snow48Cm: forecast48.cm,
    snowFullCm: forecastFull.cm,
    p10Cm: band.p10Cm,
    p50Cm: band.p50Cm,
    p90Cm: band.p90Cm,
    snowLineM: snowlmtMean === null ? null : Math.round(snowlmtMean),
    windSpeedMs: windF.sustainedMs,
    windGustMs: windF.gustMs,
    windDirDeg: windF.directionDeg,
    baseM: resort.baseM,
    slr: effSlr,
    confidence: confidence.label,
    staleHours: staleness === null ? null : round1(staleness),
    stale: staleness !== null && staleness > cfg.staleAfterHours,
    factors: {
      weights: cfg.weights,
      contributions: factors,
      windows: { next24h: forecast24, next48h: forecast48, fullRun: forecastFull },
      ensemble: band.available ? { p10Cm: band.p10Cm, p50Cm: band.p50Cm, p90Cm: band.p90Cm } : null,
      snowLine: line,
      wind: windF,
      referenceTime: input.referenceTime || null,
      slrAssumption: effSlr,
      missing: {
        forecastSteps24h: forecast24.missingSteps,
        forecastSteps48h: forecast48.missingSteps,
        ensemble: band.available ? null : 'no spread available',
        wind: windF.available ? null : 'no wind data',
      },
    },
  };
}

function factor(key, label, ratio, weight, note) {
  return {
    key: key,
    label: label,
    ratio: round3(ratio),
    weight: weight,
    contribution: round3(clamp01(ratio) * weight),
    note: note,
  };
}

function confidenceFrom(band, missing48, missing24) {
  const missing = (missing48 || 0) + (missing24 || 0);
  if (!band.available) {
    return { ratio: 0.4, label: 'unknown', note: 'no ensemble run — deterministic value only' };
  }
  const spread = band.p90Cm === null || band.p10Cm === null || band.p50Cm === null
    ? null
    : band.p90Cm - band.p10Cm;
  if (spread === null || band.p50Cm === null || band.p50Cm <= 0) {
    return { ratio: 0.4, label: 'unknown', note: 'ensemble spread unusable' };
  }
  // Tight spread around a real number is confidence; a wide band around anything is not.
  const relative = spread / Math.max(1, band.p50Cm);
  const ratio = clamp01(1 - relative) * (missing > 0 ? 0.85 : 1);
  const label = ratio > 0.6 ? 'high' : ratio > 0.3 ? 'medium' : 'low';
  return {
    ratio: round3(ratio),
    label: label,
    note: `p10-p90 ${band.p10Cm}-${band.p90Cm} cm around ${band.p50Cm} cm` + (missing > 0 ? `, ${missing} missing steps` : ''),
  };
}

/**
 * Ensemble percentiles over the same window. The adapter already converted every member
 * to cm with its own hourly temperature (params are named `sf_cm_*` for exactly that
 * reason), so this only sums them — multiplying by a ratio here would square it.
 */
function ensembleBand(ensemble, steps) {
  const empty = { available: false, p10Cm: null, p50Cm: null, p90Cm: null };
  if (!ensemble || !ensemble.params) return empty;
  const p10 = ensemble.params.sf_cm_p10;
  const p50 = ensemble.params.sf_cm_p50;
  const p90 = ensemble.params.sf_cm_p90;
  if (!p10 || !p50 || !p90) return empty;
  const a = sumSteps(p10, steps);
  const b = sumSteps(p50, steps);
  const c = sumSteps(p90, steps);
  if (b.missing === b.steps) return empty;
  return {
    available: true,
    p10Cm: round1(a.sum),
    p50Cm: round1(b.sum),
    p90Cm: round1(c.sum),
  };
}

function mergeConfig(config) {
  const out = {
    slr: DEFAULTS.slr,
    staleAfterHours: DEFAULTS.staleAfterHours,
    snowLineMargin: DEFAULTS.snowLineMargin,
    weights: {},
    targets: {},
    wind: {},
  };
  copyInto(out.weights, DEFAULTS.weights);
  copyInto(out.targets, DEFAULTS.targets);
  copyInto(out.wind, DEFAULTS.wind);
  if (config) {
    if (config.slr !== undefined) out.slr = config.slr;
    if (config.staleAfterHours !== undefined) out.staleAfterHours = config.staleAfterHours;
    if (config.snowLineMargin !== undefined) out.snowLineMargin = config.snowLineMargin;
    if (config.weights) copyInto(out.weights, config.weights);
    if (config.targets) copyInto(out.targets, config.targets);
    if (config.wind) copyInto(out.wind, config.wind);
  }
  return out;
}

function copyInto(target, source) {
  const keys = Object.keys(source);
  for (let i = 0; i < keys.length; i++) target[keys[i]] = source[keys[i]];
}

/** Rank a list, descending, keeping every factor alongside the position. */
function rankAll(entries) {
  const ranked = [];
  for (let i = 0; i < entries.length; i++) ranked.push(rankResort(entries[i]));
  ranked.sort(function (a, b) { return b.score - a.score; });
  for (let i = 0; i < ranked.length; i++) ranked[i].position = i + 1;
  return ranked;
}

module.exports = {
  DEFAULTS: DEFAULTS,
  sumSteps: sumSteps,
  meanSteps: meanSteps,
  snowDepthCm: snowDepthCm,
  hourlySnowCm: hourlySnowCm,
  slrForTemp: slrForTemp,
  peakSteps: peakSteps,
  peakStepsAt: peakStepsAt,
  windRatio: windRatio,
  windFactor: windFactor,
  snowLineFactor: snowLineFactor,
  ensembleBand: ensembleBand,
  confidenceFrom: confidenceFrom,
  rankResort: rankResort,
  rankAll: rankAll,
  mergeConfig: mergeConfig,
};
