// Reads the latest successful run through the PocketBase REST API and renders it.
// No build step, no framework: the ranking module already produced every number shown.

// App URLs must work both at / and under a subpath such as example.com/snow-alert/
// (nginx strips the prefix, see deploy/nginx/snow-alert.conf). Derive the base from this
// script's own URL so it stays correct even if the page was opened without a trailing
// slash; fall back to the document URL.
const APP_BASE = (function () {
  const src = document.currentScript && document.currentScript.src;
  try {
    return new URL('.', src || window.location.href).href;
  } catch (error) {
    return '';
  }
})();
function appUrl(path) {
  return APP_BASE + path;
}
const API = appUrl('api/collections');
const CONFIDENCE = { high: 'high confidence', medium: 'medium confidence', low: 'low confidence', unknown: 'no spread' };
const COUNTRIES = { CH: 'Switzerland', FR: 'France', IT: 'Italy', AT: 'Austria', DE: 'Germany', LI: 'Liechtenstein' };
// Inline SVG flags: no external image requests, stays sharp at any size.
const FLAGS = {
  CH: { viewBox: '0 0 32 32', shapes: [
    ['rect', { x: 0, y: 0, width: 32, height: 32, fill: '#D52B1E' }],
    ['rect', { x: 13, y: 6, width: 6, height: 20, fill: '#fff' }],
    ['rect', { x: 6, y: 13, width: 20, height: 6, fill: '#fff' }],
  ] },
  FR: { viewBox: '0 0 3 2', shapes: [
    ['rect', { x: 0, y: 0, width: 1, height: 2, fill: '#0055A4' }],
    ['rect', { x: 1, y: 0, width: 1, height: 2, fill: '#fff' }],
    ['rect', { x: 2, y: 0, width: 1, height: 2, fill: '#EF4135' }],
  ] },
  IT: { viewBox: '0 0 3 2', shapes: [
    ['rect', { x: 0, y: 0, width: 1, height: 2, fill: '#009246' }],
    ['rect', { x: 1, y: 0, width: 1, height: 2, fill: '#fff' }],
    ['rect', { x: 2, y: 0, width: 1, height: 2, fill: '#CE2B37' }],
  ] },
  AT: { viewBox: '0 0 3 2', shapes: [
    ['rect', { x: 0, y: 0, width: 3, height: 2 / 3, fill: '#ED2939' }],
    ['rect', { x: 0, y: 2 / 3, width: 3, height: 2 / 3, fill: '#fff' }],
    ['rect', { x: 0, y: 4 / 3, width: 3, height: 2 / 3, fill: '#ED2939' }],
  ] },
  DE: { viewBox: '0 0 3 2', shapes: [
    ['rect', { x: 0, y: 0, width: 3, height: 2 / 3, fill: '#000' }],
    ['rect', { x: 0, y: 2 / 3, width: 3, height: 2 / 3, fill: '#DD0000' }],
    ['rect', { x: 0, y: 4 / 3, width: 3, height: 2 / 3, fill: '#FFCE00' }],
  ] },
  LI: { viewBox: '0 0 3 2', shapes: [
    ['rect', { x: 0, y: 0, width: 3, height: 1, fill: '#002B7F' }],
    ['rect', { x: 0, y: 1, width: 3, height: 1, fill: '#CE1126' }],
    ['path', { d: 'M0.3 0.85 h0.8 v-0.35 l-0.15 0.12 -0.12 -0.22 -0.12 0.22 -0.15 -0.12 -0.12 0.22 -0.14 -0.12 z', fill: '#FFD83D' }],
  ] },
};
const SVG_NS = 'http://www.w3.org/2000/svg';
const SORTS = ['score', 'snow24_cm', 'snow48_cm', 'snow_full_cm', 'p90_cm'];
// Hourly series per ranking row id: fetched on the first tap, then kept (one run's series
// never changes). `open` survives the re-render a filter change causes.
const charts = { cache: {}, open: {} };
const CHART_HOURS = 72;
const state = { rows: [], sort: 'score', query: '', countries: [], passes: [], skipasses: [], run: null };

// Filters live in the query string so a filtered list can be shared as a link.
// URL shape: ?sort=snow24_cm&q=verb&country=CH,FR&pass=magic-pass
// Sort and empty selections are omitted, so the default view has a clean URL.
function readUrlState() {
  const params = new URLSearchParams(window.location.search);
  const sort = params.get('sort');
  if (sort && SORTS.indexOf(sort) !== -1) state.sort = sort;
  state.query = (params.get('q') || '').trim();
  const search = document.getElementById('resort-search');
  if (search) search.value = state.query;
  const wanted = (params.get('country') || '').split(',').map((c) => c.trim().toUpperCase());
  state.countries = Object.keys(COUNTRIES).filter((code) => wanted.indexOf(code) !== -1);
  const passes = (params.get('pass') || '').split(',').map((p) => p.trim()).filter(Boolean);
  state.passes = passes.filter((slug, i) => passes.indexOf(slug) === i);
  const sortSelect = document.getElementById('sort');
  if (sortSelect) sortSelect.value = state.sort;
}

function writeUrlState() {
  const params = new URLSearchParams();
  if (state.sort !== 'score') params.set('sort', state.sort);
  if (state.query) params.set('q', state.query);
  if (state.countries.length) params.set('country', state.countries.join(','));
  if (state.passes.length) params.set('pass', state.passes.join(','));
  const query = params.toString();
  const next = window.location.pathname + (query ? '?' + query : '') + window.location.hash;
  window.history.replaceState(null, '', next);
}

function passMap() {
  const map = {};
  state.skipasses.forEach((p) => { map[p.slug] = p; });
  return map;
}

// Accent- and case-insensitive fuzzy name match: every whitespace-separated query token
// must appear in the resort name as an in-order subsequence (skipping letters allowed).
// "vrb" matches Verbier, "tr vll" matches Trois Vallées, "lesarcs" matches Les Arcs.
function normalizeName(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function isSubsequence(token, haystack) {
  let at = 0;
  for (let i = 0; i < haystack.length && at < token.length; i++) {
    if (haystack[i] === token[at]) at++;
  }
  return at === token.length;
}

function fuzzyNameMatch(name, query) {
  const tokens = normalizeName(query).split(/\s+/).filter(Boolean);
  if (!tokens.length) return true;
  const haystack = normalizeName(name);
  return tokens.every((token) => isSubsequence(token, haystack));
}

function fmt(value, suffix) {
  if (value === null || value === undefined || Number.isNaN(value)) return '—';
  return Math.round(value * 10) / 10 + (suffix || '');
}

// ---- wind arrows -------------------------------------------------------------------
// Meteorological direction: the compass point the wind blows FROM. The arrow points
// downwind (where it blows TO), so 180 deg rotate = 0. Colour and length follow the
// sustained speed, in five bands shared by the row arrow and the chart strip.
const WIND_DIRS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];

function windDirLabel(deg) {
  if (deg === null || deg === undefined || Number.isNaN(deg)) return '—';
  const norm = ((Number(deg) % 360) + 360) % 360;
  return WIND_DIRS[Math.round(norm / 45) % 8] + ' ' + Math.round(norm) + '°';
}

function windBand(ms) {
  if (ms === null || ms === undefined || Number.isNaN(ms)) return 0;
  if (ms < 3) return 1;
  if (ms < 6) return 2;
  if (ms < 10) return 3;
  if (ms < 15) return 4;
  return 5;
}

function windLength(ms, min, max) {
  if (ms === null || ms === undefined || Number.isNaN(ms)) return min;
  const t = Math.max(0, Math.min(1, Number(ms) / 20));
  return Math.round((min + (max - min) * t) * 10) / 10;
}

/** Arrow pointing up (north) with total length L, in local coordinates. */
function arrowPath(L) {
  const h = L / 2;
  const w = L * 0.32;
  return 'M0 ' + h.toFixed(2) + ' L0 ' + (-h).toFixed(2)
    + ' M' + (-w).toFixed(2) + ' ' + (-h + w).toFixed(2) + ' L0 ' + (-h).toFixed(2)
    + ' L' + w.toFixed(2) + ' ' + (-h + w).toFixed(2);
}

/** Small standalone wind arrow for a row summary: rotated by direction, sized by speed. */
function windArrowEl(deg, ms, box) {
  if (deg === null || deg === undefined || Number.isNaN(deg)) return null;
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', 'w-arrow b' + windBand(ms));
  svg.setAttribute('width', box);
  svg.setAttribute('height', box);
  // 32-unit viewBox so the arrow drawn at box size has room for its half-length.
  svg.setAttribute('viewBox', '-16 -16 32 32');
  svg.setAttribute('aria-hidden', 'true');
  const g = document.createElementNS(SVG_NS, 'g');
  g.setAttribute('transform', 'rotate(' + (Number(deg) + 180) + ')');
  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', arrowPath(windLength(ms, box * 0.4, box * 0.85)));
  path.setAttribute('fill', 'none');
  path.setAttribute('stroke-width', '3.2');
  path.setAttribute('stroke-linecap', 'round');
  path.setAttribute('stroke-linejoin', 'round');
  g.appendChild(path);
  svg.appendChild(g);
  return svg;
}

function el(tag, attrs, children) {
  const node = document.createElement(tag);
  Object.entries(attrs || {}).forEach(([key, value]) => {
    if (key === 'text') node.textContent = value;
    else if (key === 'class') node.className = value;
    else node.setAttribute(key, value);
  });
  (children || []).filter(Boolean).forEach((child) => node.appendChild(child));
  return node;
}

// Small "i" help icon with a popover. Built as <details> so it works without JS state:
// click toggles, outside click / Escape closes (see listeners at the bottom).
function infoEl(children, label, right) {
  return el('details', { class: 'info' }, [
    el('summary', { 'aria-label': label || 'explanation', title: label || 'explanation', text: 'i' }),
    el('div', { class: 'tip' + (right ? ' right' : '') }, children),
  ]);
}

function infoP(text) {
  return el('p', { text: text });
}

function flagEl(code) {
  const name = COUNTRIES[code] || code || 'unknown';
  const info = FLAGS[code];
  const span = el('span', { class: 'flag', title: name, role: 'img', 'aria-label': name });
  if (!info) return span;
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', info.viewBox);
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('aria-hidden', 'true');
  info.shapes.forEach(([tag, attrs]) => {
    const shape = document.createElementNS(SVG_NS, tag);
    Object.entries(attrs).forEach(([key, value]) => shape.setAttribute(key, String(value)));
    svg.appendChild(shape);
  });
  span.appendChild(svg);
  return span;
}

// PocketBase serialises date fields as "2026-12-14 06:05:00.000Z" (space, sometimes
// already suffixed with Z). Normalise both shapes before handing to Date.
function parsePbDate(value) {
  if (!value) return null;
  let text = String(value).trim().replace(' ', 'T');
  if (!/[Zz]|[+-]\d{2}:?\d{2}$/.test(text)) text += 'Z';
  const date = new Date(text);
  return Number.isNaN(date.getTime()) ? null : date;
}

// Local browser timezone, minute precision: "2026/12/21 10:30".
function fmtDate(value) {
  const date = value instanceof Date ? value : parsePbDate(value);
  if (!date) return '—';
  const p = (n) => String(n).padStart(2, '0');
  return date.getFullYear() + '/' + p(date.getMonth() + 1) + '/' + p(date.getDate())
    + ' ' + p(date.getHours()) + ':' + p(date.getMinutes());
}

async function get(path) {
  const res = await fetch(path, { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(path + ' -> ' + res.status);
  return res.json();
}

function setStatus(text) {
  document.getElementById('status').textContent = text;
}

async function load() {
  setStatus('loading…');
  const filter = encodeURIComponent('status = "ok"');
  const runs = await get(`${API}/runs/records?perPage=1&sort=-finished_at&filter=${filter}`);
  const run = runs.items[0];
  if (!run) {
    state.rows = [];
    state.run = null;
    render();
    setStatus('no successful run yet — trigger one from Dashboard > Settings > Crons');
    return;
  }
  const [rankings, passes] = await Promise.all([
    // expand=resort carries base_m/peak_m for the chart's snow-line marks
    get(`${API}/rankings/records?perPage=200&sort=position&expand=resort&filter=${encodeURIComponent(`run = "${run.id}"`)}`),
    get(`${API}/skipasses/records?perPage=50&sort=name&filter=${encodeURIComponent('enabled = true')}`)
      .catch(() => ({ items: [] })),
  ]);
  state.rows = rankings.items;
  state.skipasses = passes.items;
  state.run = run;
  loadedAt = Date.now();
  renderCountryFilter();
  renderPassFilter();
  render();
  setStatus(rankings.items.length + ' resorts ranked');
}

// Rebuild the country filter from the rows actually present, keeping the selection.
// Multi-select: no box ticked means all countries.
function renderCountryFilter() {
  const box = document.getElementById('country-options');
  const label = document.getElementById('country-label');
  const counts = {};
  state.rows.forEach((row) => {
    if (row.country) counts[row.country] = (counts[row.country] || 0) + 1;
  });
  box.textContent = '';
  Object.keys(COUNTRIES).forEach((code) => {
    if (!counts[code] && state.countries.indexOf(code) === -1) return;
    const input = el('input', {
      type: 'checkbox',
      value: code,
      'data-country': code,
    });
    input.checked = state.countries.indexOf(code) !== -1;
    box.appendChild(el('label', { class: 'option' }, [
      input,
      flagEl(code),
      el('span', { text: COUNTRIES[code] }),
      el('span', { class: 'count', text: String(counts[code] || 0) }),
    ]));
  });

  label.textContent = '';
  if (!state.countries.length) {
    label.appendChild(el('span', { text: 'all' }));
  } else {
    state.countries.forEach((code) => label.appendChild(flagEl(code)));
  }
}

// Rebuild the ski-pass filter from the passes present on this run's rows, keeping the
// selection. Multi-select: ticked passes show the union of their resorts; none = all.
function renderPassFilter() {
  const box = document.getElementById('pass-options');
  const label = document.getElementById('pass-label');
  if (!box) return;
  const counts = {};
  state.rows.forEach((row) => {
    (row.passes || []).forEach((slug) => { counts[slug] = (counts[slug] || 0) + 1; });
  });
  box.textContent = '';
  const known = passMap();
  state.skipasses.forEach((p) => {
    if (!counts[p.slug] && state.passes.indexOf(p.slug) === -1) return;
    const input = el('input', { type: 'checkbox', value: p.slug, 'data-pass': p.slug });
    input.checked = state.passes.indexOf(p.slug) !== -1;
    box.appendChild(el('label', { class: 'option' }, [
      input,
      el('span', { text: p.name, title: (p.countries ? p.countries + ' · ' : '') + (p.website || '') }),
      el('span', { class: 'count', text: String(counts[p.slug] || 0) }),
    ]));
  });
  if (!box.children.length) {
    box.appendChild(el('span', { class: 'meta', text: 'no passes linked in this run' }));
  }

  label.textContent = '';
  if (!state.passes.length) {
    label.appendChild(el('span', { text: 'all' }));
  } else {
    label.appendChild(el('span', {
      text: state.passes.map((slug) => (known[slug] ? known[slug].name : slug)).join(' + '),
    }));
  }
}

function render() {
  updateToggleLabel();
  const run = state.run;
  const meta = document.getElementById('run-meta');
  if (!run) {
    meta.textContent = '';
  } else {
    const finished = parsePbDate(run.finished_at);
    meta.textContent = 'forecast run ' + fmtDate(run.reference_time)
      + (finished ? ' · refreshed ' + fmtDate(finished) : '');
  }

  const list = document.getElementById('list');
  list.textContent = '';
  const rows = state.rows.filter((row) => {
    if (state.query && !fuzzyNameMatch(row.resort_name, state.query)) return false;
    if (state.countries.length && state.countries.indexOf(row.country) === -1) return false;
    if (state.passes.length) {
      const rowPasses = row.passes || [];
      let hit = false;
      for (let i = 0; i < state.passes.length; i++) {
        if (rowPasses.indexOf(state.passes[i]) !== -1) { hit = true; break; }
      }
      if (!hit) return false;
    }
    return true;
  });
  rows.sort((a, b) => (b[state.sort] || 0) - (a[state.sort] || 0));

  if (!rows.length) {
    list.appendChild(el('li', { class: 'row meta', text: state.rows.length ? 'no resorts match these filters' : 'nothing to show' }));
    return;
  }

  const passesBySlug = passMap();

  rows.forEach((row, index) => {
    const factors = row.factors || {};
    const line = factors.snowLine || {};
    const missing = factors.missing || {};

    const numbers = el('div', { class: 'numbers' }, [
      el('span', { title: 'cumulative fresh snow from now over the next 24 / 48 / 72 hourly steps' }, [
        document.createTextNode('Next: 1 day: '),
        el('b', { text: fmt(row.snow24_cm, ' cm') }),
        document.createTextNode(', 2 days: '),
        el('b', { text: fmt(row.snow48_cm, ' cm') }),
        document.createTextNode(', 3 days: '),
        el('b', { text: fmt(row.snow_full_cm, ' cm') }),
      ]),
      el('span', {
        text: row.snowline_m === null || row.snowline_m === undefined
          ? 'snow line n/a'
          : 'snow line ' + fmt(row.snowline_m, ' m') + ' vs base ' + fmt(line.baseM, ' m'),
        title: 'mean modelled snow line over 2 days vs resort base altitude',
      }),
      el('span', { text: 'slr ' + fmt(row.slr), title: 'snow-to-liquid ratio used: cm snow per mm water' }),
      el('span', { class: 'wind-line' }, [
        windArrowEl(row.wind_dir_deg, row.wind_speed_ms, 30),
        el('span', {
          text: 'wind ' + fmt(row.wind_speed_ms, ' m/s') + ', gusts ' + fmt(row.wind_gust_ms, ' m/s')
            + (row.wind_dir_deg === null || row.wind_dir_deg === undefined ? '' : ' from ' + windDirLabel(row.wind_dir_deg)),
          title: 'peak 10 m sustained wind and gust over the next 24 h: strong wind drifts the snow and closes lifts, so it lowers the score. The arrow points downwind at the windiest hour; longer and redder = stronger.',
        }),
      ]),
      infoEl([
        el('p', { text: 'New-snow numbers come from the deterministic Open-Meteo forecast of the national model for the resort country (snowfall water equivalent × SLR).' }),
        el('ul', {}, [
          el('li', { text: 'Next 1 / 2 / 3 days — cumulative fresh snow from now, summed hour by hour at each hour\'s own SLR over the next 24 / 48 / 72 hourly steps. The 3-day value is a rolling 72 h window, not calendar days, and is outside the ensemble horizon and the score; hours past the national model horizon come from DWD ICON.' }),
          el('li', { text: 'snow line vs base — mean modelled snow line over 2 days against the resort base altitude. Base ≈ line is marginal; 200 m above gets full credit, 400 m below gets none.' }),
          el('li', { text: 'slr — snow-to-liquid ratio, cm snow per mm water, derived from the mean temperature over the next day and clamped to 0.7–1.5.' }),
          el('li', { text: 'wind / gusts — peak 10 m sustained wind and gust over the next 24 h in m/s, plus the direction the wind blows from at the windiest hour. Calm wind scores full marks up to 4 m/s sustained and 8 m/s gusts, zero from 12 m/s and 20 m/s; the factor takes the worse of the two. Strong wind moves the powder off the slope and closes lifts.' }),
          el('li', { text: 'wind arrow — points downwind (where the wind blows to), rotated by direction; length and colour follow the sustained speed, from pale blue (under 3 m/s) through teal, amber and orange to purple (15 m/s and up).' }),
        ]),
      ], 'what these numbers mean'),
    ]);

    const confBadge = el('span', {
      class: 'badge' + (row.confidence === 'low' || row.confidence === 'unknown' ? ' warn' : ''),
      text: CONFIDENCE[row.confidence] || 'unknown confidence',
      title: 'agreement between deterministic forecast and ensemble spread',
    });
    const confHelp = infoEl([
      el('p', { text: 'Confidence compares the 2-day ensemble spread (p10–p90) with the median p50: tight spread around a real number scores high, wide spread scores low. Any missing hourly steps pull it down.' }),
      el('ul', {}, [
        el('li', { text: 'high confidence — spread is narrow relative to p50.' }),
        el('li', { text: 'medium confidence — moderate spread.' }),
        el('li', { text: 'low confidence — wide spread; treat the number as a hint.' }),
        el('li', { text: 'no spread — ensemble data missing or unusable; deterministic value only.' }),
        el('li', { text: 'stale forecast — the forecast run is older than 6 h, so the model may have moved on.' }),
      ]),
      el('p', { class: 'meta', text: 'Badges never hide the numbers; they only qualify them.' }),
    ], 'what the badges mean', true);
    // stale + pass badges stay next to the resort name
    const badges = el('span', { class: 'badges' });
    if (row.stale) {
      badges.appendChild(el('span', {
        class: 'badge warn',
        text: 'stale forecast',
        title: 'forecast run is more than 6 h old',
      }));
    }
    const wind = factors.wind;
    if (wind && wind.available && wind.ratio < 0.5) {
      badges.appendChild(el('span', {
        class: 'badge warn',
        text: 'strong wind',
        title: 'peak wind ' + fmt(wind.sustainedMs, ' m/s') + ', gusts ' + fmt(wind.gustMs, ' m/s')
          + ' over the next ' + wind.steps + ' h — powder gets drifted and lifts may close',
      }));
    }
    (row.passes || []).forEach((slug) => {
      const p = passesBySlug[slug];
      badges.appendChild(el('span', {
        class: 'badge pass',
        text: p ? p.name : slug,
        title: 'ski pass' + (p && p.countries ? ' · ' + p.countries : '') + (p && p.website ? ' · ' + p.website : ''),
      }));
    });
    const contributions = factors.contributions || [];
    const detailRows = contributions.map((c) =>
      el('tr', {}, [
        el('td', { text: c.label }),
        el('td', { class: 'num', text: String(c.weight) }),
        el('td', { class: 'num', text: c.ratio.toFixed(2) }),
        el('td', { class: 'num', text: c.contribution.toFixed(3) }),
        el('td', { text: c.note }),
      ])
    );

    const notes = [];
    if (missing.ensemble) notes.push('ensemble: ' + missing.ensemble);
    if (missing.forecastSteps48h) notes.push(missing.forecastSteps48h + ' missing hourly step(s) in 2 days');
    if (missing.wind) notes.push('wind: ' + missing.wind);
    const source = factors.source;
    if (source && source.model) {
      const filled = source.filledFromFallback || {};
      const filledText = Object.keys(filled).filter((k) => filled[k] > 0).map((k) => k + ' ' + filled[k] + ' h').join(', ');
      notes.push('model ' + source.model + (filledText ? ' (from ' + source.fallback + ': ' + filledText + ')' : ''));
    }

    const details = el('details', {}, [
      el('summary', { text: 'why this rank' }),
      el('div', { class: 'table-wrap' }, [
        el('table', {}, [
          el('thead', {}, [
            el('tr', {}, [
              el('th', { text: 'factor' }),
              el('th', { text: 'weight' }),
              el('th', { text: 'scaled' }),
              el('th', { text: 'points' }),
              el('th', { text: 'basis' }),
            ]),
          ]),
          el('tbody', {}, detailRows),
        ]),
      ]),
    ]);
    if (notes.length) details.appendChild(el('p', { class: 'meta', text: notes.join(' · ') }));

    // Tapping the row head opens the hourly chart below the numbers. The chart host keeps
    // its row id so a background fetch can find it again after a re-render.
    const chartHost = el('div', { class: 'chart', 'data-chart': row.id });
    chartHost.hidden = !charts.open[row.id];
    const head = el('div', {
      class: 'row-head',
      role: 'button',
      tabindex: '0',
      'aria-expanded': charts.open[row.id] ? 'true' : 'false',
      title: 'show the hourly forecast behind these numbers',
    }, [
      el('span', { class: 'pos', text: String(index + 1) }),
      el('span', { class: 'name', text: row.resort_name || 'unknown' }),
      flagEl(row.country),
      badges,
      el('span', { class: 'score-group' }, [
        confBadge,
        confHelp,
        el('span', { class: 'score', text: fmt(row.score), title: 'weighted score, 0-100' }),
      ]),
    ]);
    const li = el('li', { class: 'row', 'data-row': row.id }, [head, numbers, chartHost, details]);
    list.appendChild(li);
    if (charts.open[row.id]) openChart(chartHost, row);
  });
}

// ---- hourly chart -------------------------------------------------------------------
// One SVG per opened row, three stacked panels over one 72 h time axis: snow and rain
// bars with the cumulative line and the ensemble band, the snow line against base and
// peak, temperature and gusts. Everything comes from one `series` record; the numbers in
// the row above are the sums of these bars.

const CHART_PAD = { l: 32, r: 36, t: 10, b: 18 };
const CHART_PANELS = { snow: 108, line: 66, temp: 66, windstrip: 34, gap: 16 };
const CHART_MIN_W = 260;
const CHART_MAX_W = 960;
const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function svgEl(tag, attrs) {
  const node = document.createElementNS(SVG_NS, tag);
  Object.entries(attrs || {}).forEach(([key, value]) => {
    if (key === 'text') node.textContent = value;
    else node.setAttribute(key, String(value));
  });
  return node;
}

function maxOf(lists, floor) {
  let max = floor;
  lists.forEach((values) => {
    (values || []).forEach((v) => {
      if (v !== null && v !== undefined && !Number.isNaN(v) && v > max) max = v;
    });
  });
  return max;
}

function minOf(lists, ceiling) {
  let min = ceiling;
  lists.forEach((values) => {
    (values || []).forEach((v) => {
      if (v !== null && v !== undefined && !Number.isNaN(v) && v < min) min = v;
    });
  });
  return min;
}

// Running total that skips unknown hours instead of resetting: the cumulative line is the
// sum of what is known, exactly like the row's window numbers.
function runningTotal(values) {
  const out = [];
  let total = 0;
  for (let i = 0; i < CHART_HOURS; i++) {
    const v = values && values[i];
    if (v !== null && v !== undefined && !Number.isNaN(v)) total += v;
    out.push(Math.round(total * 100) / 100);
  }
  return out;
}

/** Path through hourly values, broken wherever an hour is unknown. */
function linePath(values, xFor, yFor) {
  let d = '';
  let pen = false;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (v === null || v === undefined || Number.isNaN(v)) { pen = false; continue; }
    d += (pen ? 'L' : 'M') + xFor(i).toFixed(1) + ' ' + yFor(v).toFixed(1) + ' ';
    pen = true;
  }
  return d.trim();
}

function hourDate(startMs, i) {
  return new Date(startMs + i * 3600000);
}

function hourLabel(date) {
  const p = (n) => String(n).padStart(2, '0');
  return DAY_NAMES[date.getDay()] + ' ' + date.getDate() + ' ' + MONTH_NAMES[date.getMonth()]
    + ', ' + p(date.getHours()) + ':00';
}

function modelAt(hours, flagKey, i) {
  const flags = (hours.filled || {})[flagKey];
  return flags && flags[i] ? hours.fallback : hours.model;
}

function tipRow(label, value, model) {
  return el('div', { class: 'tip-row' }, [
    el('span', { class: 'tip-key', text: label }),
    el('span', { class: 'tip-val', text: value }),
    el('span', { class: 'tip-src', text: model || '' }),
  ]);
}

/** The tooltip body for one hour: only the series under the cursor, plus its model. */
function chartTooltip(entry, index, series, cum) {
  const h = entry.hours;
  const box = el('div', { class: 'chart-tip-body' });
  box.appendChild(el('div', { class: 'tip-head', text: hourLabel(hourDate(entry.startMs, index)) }));
  if (series === 'snow') {
    const snow = h.snow_cm[index];
    const water = h.sf_mm[index];
    const ratio = h.slr[index];
    box.appendChild(tipRow('snow', snow === null || snow === undefined ? '—'
      : fmt(snow, ' cm') + ' (' + fmt(water, ' mm') + ' × ' + fmt(ratio) + ')', modelAt(h, 'sf', index)));
  } else if (series === 'rain') {
    box.appendChild(tipRow('rain', fmt(h.rain_mm[index], ' mm'), modelAt(h, 'rain', index)));
  } else if (series === 'cum') {
    box.appendChild(tipRow('cumulative', fmt(cum ? cum[index] : null, ' cm'), modelAt(h, 'sf', index)));
  } else if (series === 'ens') {
    if (h.ens && h.ens.p50_cm && index < h.ens.p50_cm.length && h.ens.p50_cm[index] !== null) {
      box.appendChild(tipRow('ensemble', fmt(h.ens.p10_cm[index]) + '–' + fmt(h.ens.p90_cm[index], ' cm')
        + ' (p50 ' + fmt(h.ens.p50_cm[index]) + ')', h.ens.model));
    }
  } else if (series === 'snowlmt') {
    box.appendChild(tipRow('snow line', fmt(h.snowlmt_m[index], ' m'), modelAt(h, 'snowlmt', index)));
  } else if (series === 'temp') {
    box.appendChild(tipRow('temp', fmt(h.t2m_c[index], ' °C'), modelAt(h, 't2m', index)));
  } else if (series === 'gust') {
    box.appendChild(tipRow('gust', fmt(h.gust_ms[index], ' m/s'), modelAt(h, 'gust', index)));
  } else if (series === 'wind') {
    const deg = h.wdir_deg ? h.wdir_deg[index] : null;
    box.appendChild(tipRow('wind', fmt(h.wind_ms ? h.wind_ms[index] : null, ' m/s'), modelAt(h, 'wind', index)));
    box.appendChild(tipRow('direction', windDirLabel(deg), modelAt(h, 'wind_dir', index)));
    box.appendChild(tipRow('gust', fmt(h.gust_ms ? h.gust_ms[index] : null, ' m/s'), modelAt(h, 'gust', index)));
  }
  return box;
}

/**
 * Build the chart for one series record.
 * @param {{startMs: number, hours: object}} entry
 * @param {object} row  the ranking record, for base/peak marks
 * @param {number} width  measured container width in CSS px
 */
function buildChart(entry, row, width) {
  const h = entry.hours;
  const W = Math.max(CHART_MIN_W, Math.min(CHART_MAX_W, Math.round(width)));
  const innerW = W - CHART_PAD.l - CHART_PAD.r;
  const barW = innerW / CHART_HOURS;
  const snowTop = CHART_PAD.t;
  const snowBottom = snowTop + CHART_PANELS.snow;
  const lineTop = snowBottom + CHART_PANELS.gap;
  const lineBottom = lineTop + CHART_PANELS.line;
  const tempTop = lineBottom + CHART_PANELS.gap;
  const tempBottom = tempTop + CHART_PANELS.temp;
  const windTop = tempBottom + CHART_PANELS.gap;
  const windBottom = windTop + CHART_PANELS.windstrip;
  const H = windBottom + CHART_PAD.b;

  const left = (i) => CHART_PAD.l + i * barW;
  const mid = (i) => CHART_PAD.l + (i + 0.5) * barW;
  const scale = (v, lo, hi, top, bottom) => bottom - ((v - lo) / (hi - lo || 1)) * (bottom - top);

  const svg = svgEl('svg', {
    class: 'chart-svg',
    width: W,
    height: H,
    viewBox: '0 0 ' + W + ' ' + H,
    role: 'img',
    'aria-label': 'hourly forecast for ' + (row.resort_name || 'this resort'),
  });

  // --- shared background: day separators, +24/+48 marks, past hours ---
  for (let i = 0; i < CHART_HOURS; i++) {
    const date = hourDate(entry.startMs, i);
    if (date.getHours() !== 0) continue;
    svg.appendChild(svgEl('line', { class: 'c-midnight', x1: left(i), x2: left(i), y1: CHART_PAD.t, y2: windBottom }));
    svg.appendChild(svgEl('text', {
      class: 'c-axis c-right', x: left(i) + 3, y: H - 6,
      text: DAY_NAMES[date.getDay()] + ' ' + date.getDate() + ' ' + MONTH_NAMES[date.getMonth()],
    }));
  }
  [24, 48].forEach((i) => {
    svg.appendChild(svgEl('line', { class: 'c-daymark', x1: left(i), x2: left(i), y1: CHART_PAD.t, y2: windBottom }));
    svg.appendChild(svgEl('text', {
      class: 'c-axis c-daymark-label', x: left(i), y: CHART_PAD.t + 8,
      text: i === 24 ? '1 day' : '2 days',
    }));
  });
  const elapsed = (Date.now() - entry.startMs) / 3600000;
  if (elapsed > 0) {
    const until = Math.min(CHART_HOURS, elapsed);
    svg.appendChild(svgEl('rect', {
      class: 'c-past', x: CHART_PAD.l, y: CHART_PAD.t,
      width: Math.max(0, until * barW), height: windBottom - CHART_PAD.t,
    }));
  }

  // --- panel 1: snow and rain bars, cumulative line, ensemble band ---
  const barMax = maxOf([h.snow_cm, h.rain_mm], 1);
  const cum = runningTotal(h.snow_cm);
  const band = h.ens && h.ens.p90_cm ? h.ens : null;
  const cumMax = Math.max(1, maxOf([cum, band ? band.p90_cm : null], 0));
  const cumY = (v) => scale(v, 0, cumMax, snowTop, snowBottom);
  let bandUpper = '';
  let bandLower = '';
  let bandN = 0;
  let p50Path = '';
  if (band) {
    for (let i = 0; i < band.p90_cm.length && i < CHART_HOURS; i++) {
      if (band.p90_cm[i] === null || band.p10_cm[i] === null) break;
      bandUpper += (bandN ? 'L' : 'M') + mid(i).toFixed(1) + ' ' + cumY(band.p90_cm[i]).toFixed(1) + ' ';
      bandLower = 'L' + mid(i).toFixed(1) + ' ' + cumY(band.p10_cm[i]).toFixed(1) + ' ' + bandLower;
      bandN++;
    }
    if (bandN > 1) p50Path = linePath(band.p50_cm.slice(0, bandN), mid, cumY);
  }
  const cumPath = linePath(cum, mid, cumY);
  // Hit paths go under the bars so a bar under the cursor wins over a nearby line.
  svg.appendChild(svgEl('path', { class: 'c-hit', d: cumPath, 'data-series': 'cum' }));
  if (p50Path) svg.appendChild(svgEl('path', { class: 'c-hit', d: p50Path, 'data-series': 'ens' }));
  for (let i = 0; i < CHART_HOURS; i++) {
    const snow = h.snow_cm[i];
    const rain = h.rain_mm[i];
    const half = Math.max(0.6, barW / 2 - 0.3);
    if (snow !== null && snow !== undefined && snow > 0) {
      const top = scale(snow, 0, barMax, snowTop, snowBottom);
      svg.appendChild(svgEl('rect', {
        class: 'c-snow' + ((h.filled || {}).sf && h.filled.sf[i] ? ' c-filled' : ''),
        x: left(i), y: top, width: half, height: Math.max(0.5, snowBottom - top),
        'data-series': 'snow',
      }));
    }
    if (rain !== null && rain !== undefined && rain > 0) {
      const top = scale(rain, 0, barMax, snowTop, snowBottom);
      svg.appendChild(svgEl('rect', {
        class: 'c-rain' + ((h.filled || {}).rain && h.filled.rain[i] ? ' c-filled' : ''),
        x: left(i) + barW / 2, y: top, width: half, height: Math.max(0.5, snowBottom - top),
        'data-series': 'rain',
      }));
    }
  }
  if (band && bandN > 1) {
    svg.appendChild(svgEl('path', { class: 'c-band', d: bandUpper + bandLower + 'Z' }));
    svg.appendChild(svgEl('path', { class: 'c-p50', d: p50Path, 'data-series': 'ens' }));
  }
  svg.appendChild(svgEl('path', { class: 'c-cum', d: cumPath, 'data-series': 'cum' }));
  svg.appendChild(svgEl('text', { class: 'c-axis', x: CHART_PAD.l - 4, y: snowTop + 8, text: fmt(barMax) }));
  svg.appendChild(svgEl('text', { class: 'c-axis', x: CHART_PAD.l - 4, y: snowBottom, text: 'cm/h' }));
  svg.appendChild(svgEl('text', {
    class: 'c-axis c-right', x: W - CHART_PAD.r + 4, y: snowTop + 8, text: fmt(cumMax),
  }));
  svg.appendChild(svgEl('text', { class: 'c-axis c-right', x: W - CHART_PAD.r + 4, y: snowBottom, text: 'Σ cm' }));

  // --- panel 2: snow line, with the resort base and peak as horizontal marks ---
  const snowLineFactor = (row.factors || {}).snowLine || {};
  const baseM = snowLineFactor.baseM === undefined || snowLineFactor.baseM === null
    ? (row.expand && row.expand.resort ? row.expand.resort.base_m : null)
    : snowLineFactor.baseM;
  const peakM = row.expand && row.expand.resort ? row.expand.resort.peak_m : null;
  const marks = [baseM, peakM].filter((v) => v !== null && v !== undefined);
  const lineHi = maxOf([h.snowlmt_m, marks], -Infinity);
  const lineLo = minOf([h.snowlmt_m, marks], Infinity);
  if (lineHi > -Infinity && lineLo < Infinity) {
    const padM = Math.max(50, (lineHi - lineLo) * 0.1);
    const hi = lineHi + padM;
    const lo = Math.max(0, lineLo - padM);
    const yFor = (v) => scale(v, lo, hi, lineTop, lineBottom);
    [[baseM, 'base'], [peakM, 'peak']].forEach(([value, label]) => {
      if (value === null || value === undefined) return;
      svg.appendChild(svgEl('line', {
        class: 'c-mark', x1: CHART_PAD.l, x2: W - CHART_PAD.r, y1: yFor(value), y2: yFor(value),
      }));
      svg.appendChild(svgEl('text', {
        class: 'c-axis c-right', x: W - CHART_PAD.r + 4, y: yFor(value) + 3,
        text: label,
      }));
    });
    const snowlmtPath = linePath(h.snowlmt_m, mid, yFor);
    svg.appendChild(svgEl('path', { class: 'c-hit', d: snowlmtPath, 'data-series': 'snowlmt' }));
    svg.appendChild(svgEl('path', { class: 'c-snowlmt', d: snowlmtPath, 'data-series': 'snowlmt' }));
    svg.appendChild(svgEl('text', { class: 'c-axis', x: CHART_PAD.l - 4, y: lineTop + 8, text: Math.round(hi) }));
    svg.appendChild(svgEl('text', { class: 'c-axis', x: CHART_PAD.l - 4, y: lineBottom, text: 'm' }));
  } else {
    svg.appendChild(svgEl('text', {
      class: 'c-axis c-note', x: CHART_PAD.l + 4, y: (lineTop + lineBottom) / 2, text: 'no snow line in this run',
    }));
  }

  // --- panel 3: temperature with a 0 C reference, gusts on their own scale ---
  const tHi = Math.ceil(maxOf([h.t2m_c, [0]], -Infinity));
  const tLo = Math.floor(minOf([h.t2m_c, [0]], Infinity));
  const tempY = (v) => scale(v, tLo, tHi, tempTop, tempBottom);
  svg.appendChild(svgEl('line', {
    class: 'c-zero', x1: CHART_PAD.l, x2: W - CHART_PAD.r, y1: tempY(0), y2: tempY(0),
  }));
  svg.appendChild(svgEl('text', { class: 'c-axis', x: CHART_PAD.l - 4, y: tempY(0) + 3, text: '0°' }));
  const tempPath = linePath(h.t2m_c, mid, tempY);
  const gustMax = Math.max(1, maxOf([h.gust_ms], 0));
  const gustPath = linePath(h.gust_ms, mid, (v) => scale(v, 0, gustMax, tempTop, tempBottom));
  svg.appendChild(svgEl('path', { class: 'c-hit', d: tempPath, 'data-series': 'temp' }));
  svg.appendChild(svgEl('path', { class: 'c-hit', d: gustPath, 'data-series': 'gust' }));
  svg.appendChild(svgEl('path', { class: 'c-temp', d: tempPath, 'data-series': 'temp' }));
  svg.appendChild(svgEl('path', { class: 'c-gust', d: gustPath, 'data-series': 'gust' }));
  svg.appendChild(svgEl('text', { class: 'c-axis', x: CHART_PAD.l - 4, y: tempTop + 8, text: tHi + '°' }));
  svg.appendChild(svgEl('text', {
    class: 'c-axis c-right', x: W - CHART_PAD.r + 4, y: tempTop + 8, text: fmt(gustMax, ' m/s'),
  }));

  // --- panel 4: wind arrows every 6 h, length and colour by sustained speed ---
  const windCy = (windTop + windBottom) / 2;
  svg.appendChild(svgEl('text', { class: 'c-axis', x: CHART_PAD.l - 4, y: windTop + 9, text: 'wind' }));
  const windValues = h.wind_ms || [];
  const wdirValues = h.wdir_deg || [];
  for (let i = 0; i < CHART_HOURS; i += 6) {
    const speed = windValues[i];
    const deg = wdirValues[i];
    if (speed === null || speed === undefined || deg === null || deg === undefined) continue;
    const len = windLength(speed, 5, 13);
    svg.appendChild(svgEl('path', {
      class: 'c-windarrow b' + windBand(speed),
      d: arrowPath(len),
      transform: 'translate(' + mid(i).toFixed(1) + ' ' + windCy.toFixed(1) + ') rotate(' + (Number(deg) + 180) + ')',
    }));
  }
  // one transparent hit area over the strip, so hovering any arrow gives that hour's wind
  svg.appendChild(svgEl('rect', {
    class: 'c-hit-strip', x: CHART_PAD.l, y: windTop, width: innerW, height: CHART_PANELS.windstrip,
    fill: 'rgba(0,0,0,0)', 'data-series': 'wind',
  }));

  // --- cursor + tooltip ---
  const cursor = svgEl('line', { class: 'c-cursor', x1: 0, x2: 0, y1: CHART_PAD.t, y2: windBottom, hidden: 'true' });
  svg.appendChild(cursor);

  const tip = el('div', { class: 'chart-tip' });
  tip.hidden = true;
  const wrap = el('div', { class: 'chart-wrap' }, [svg, tip]);

  const indexAt = (clientX) => {
    const box = svg.getBoundingClientRect();
    const x = clientX - box.left - CHART_PAD.l;
    return Math.max(0, Math.min(CHART_HOURS - 1, Math.floor(x / barW)));
  };
  // Which mark is actually under the pointer? Only that series gets a tooltip.
  const seriesAt = (clientX, clientY) => {
    const node = document.elementFromPoint(clientX, clientY);
    const mark = node && node.closest ? node.closest('[data-series]') : null;
    return mark ? mark.getAttribute('data-series') : null;
  };
  const show = (clientX, clientY) => {
    const series = seriesAt(clientX, clientY);
    if (!series) { hide(); return; }
    const i = indexAt(clientX);
    cursor.setAttribute('x1', mid(i));
    cursor.setAttribute('x2', mid(i));
    cursor.removeAttribute('hidden');
    tip.textContent = '';
    tip.appendChild(chartTooltip(entry, i, series, cum));
    tip.hidden = false;
    const tipW = tip.offsetWidth || 180;
    tip.style.left = Math.max(0, Math.min(W - tipW, mid(i) - tipW / 2)) + 'px';
  };
  const hide = () => {
    cursor.setAttribute('hidden', 'true');
    tip.hidden = true;
  };
  let dragging = false;
  svg.addEventListener('pointerdown', (event) => {
    dragging = true;
    show(event.clientX, event.clientY);
  });
  svg.addEventListener('pointermove', (event) => {
    if (event.pointerType === 'mouse' || dragging) show(event.clientX, event.clientY);
  });
  svg.addEventListener('pointerup', () => { dragging = false; });
  svg.addEventListener('pointercancel', () => { dragging = false; hide(); });
  svg.addEventListener('pointerleave', (event) => {
    dragging = false;
    if (event.pointerType === 'mouse') hide();
  });

  const legend = el('p', { class: 'meta chart-legend' }, [
    el('span', { class: 'key k-snow', text: 'snow cm/h' }),
    el('span', { class: 'key k-rain', text: 'rain mm/h' }),
    el('span', { class: 'key k-cum', text: 'cumulative cm' }),
    el('span', { class: 'key k-band', text: band ? 'ensemble p10–p90, 48 h' : 'no ensemble band' }),
    el('span', { class: 'key k-temp', text: 'temperature' }),
    el('span', { class: 'key k-gust', text: 'gusts' }),
    el('span', { class: 'key k-wind', text: 'wind: arrow points downwind, longer and redder = stronger' }),
    el('span', { text: 'lighter bars: hours filled from ' + (h.fallback || 'the fallback model') }),
  ]);

  const fragment = document.createDocumentFragment();
  fragment.appendChild(wrap);
  fragment.appendChild(legend);
  return fragment;
}

// PocketBase stores the series start as a date field; everything else is in `hours`.
function seriesEntry(record) {
  const start = parsePbDate(record.start);
  return { startMs: start ? start.getTime() : Date.now(), hours: record.hours || {} };
}

async function loadSeries(row) {
  const run = state.run;
  if (!run) return { status: 'missing' };
  const filter = encodeURIComponent('run = "' + run.id + '" && resort = "' + row.resort + '"');
  const res = await get(`${API}/series/records?perPage=1&filter=${filter}`);
  const record = res.items[0];
  if (!record || !record.hours || !record.hours.snow_cm) return { status: 'missing' };
  const entry = seriesEntry(record);
  entry.status = 'ok';
  return entry;
}

function paintChart(host, row) {
  const entry = charts.cache[row.id];
  host.textContent = '';
  if (!entry || entry.status === 'loading') {
    host.appendChild(el('p', { class: 'meta', text: 'loading hourly forecast…' }));
    return;
  }
  if (entry.status === 'missing') {
    host.appendChild(el('p', { class: 'meta', text: 'no hourly data for this run' }));
    return;
  }
  if (entry.status === 'error') {
    host.appendChild(el('p', { class: 'meta error', text: 'hourly forecast unavailable: ' + entry.message }));
    return;
  }
  const width = host.getBoundingClientRect().width || host.clientWidth;
  host.appendChild(buildChart(entry, row, width));
}

function openChart(host, row) {
  const cached = charts.cache[row.id];
  if (cached && cached.status !== 'error') {
    paintChart(host, row);
    return;
  }
  charts.cache[row.id] = { status: 'loading' };
  paintChart(host, row);
  loadSeries(row)
    .then((entry) => { charts.cache[row.id] = entry; })
    .catch((error) => { charts.cache[row.id] = { status: 'error', message: error.message }; })
    .then(() => {
      if (!charts.open[row.id]) return;
      const current = document.querySelector('[data-chart="' + row.id + '"]');
      if (current) paintChart(current, row);
    });
}

function toggleChart(li, row) {
  const host = li.querySelector('[data-chart]');
  const head = li.querySelector('.row-head');
  const open = !charts.open[row.id];
  charts.open[row.id] = open;
  host.hidden = !open;
  if (head) head.setAttribute('aria-expanded', open ? 'true' : 'false');
  if (open) openChart(host, row);
  else host.textContent = '';
}

// Re-measure open charts after a resize or an orientation change: the SVG is drawn in
// real pixels, so it is rebuilt rather than stretched.
let resizeTimer = null;
function repaintOpenCharts() {
  if (resizeTimer) clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    state.rows.forEach((row) => {
      if (!charts.open[row.id]) return;
      const host = document.querySelector('[data-chart="' + row.id + '"]');
      if (host) paintChart(host, row);
    });
  }, 150);
}

// Realtime: a new run inserted by the cron job reloads the list, no polling.
function subscribe() {
  if (!window.EventSource) return;
  const source = new EventSource(appUrl('api/realtime'));
  source.addEventListener('PB_CONNECT', (event) => {
    const data = JSON.parse(event.data);
    fetch(appUrl('api/realtime'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clientId: data.clientId, subscriptions: ['runs'] }),
    }).catch(() => setStatus('realtime subscribe failed'));
  });
  source.addEventListener('message', () => {
    reload();
  });
}

// Filters and sort render from the rows already in memory: instant, works on a bad link,
// no request per tap. Freshness comes from the realtime subscription (new run -> load())
// and from a background revalidate when the tab comes back into view after STALE_MS.
const STALE_MS = 5 * 60 * 1000;
let loadedAt = 0;

function reload() {
  load().catch((error) => setStatus('error: ' + error.message));
}

function revalidate() {
  if (document.visibilityState === 'hidden') return;
  if (Date.now() - loadedAt < STALE_MS) return;
  load().catch(() => { /* keep showing the rows we already have */ });
}

// Row tap -> hourly chart. Delegated, because the list is rebuilt on every filter change.
// Clicks inside an "i" popover or the "why this rank" block keep their own meaning.
function rowFromEvent(event) {
  if (event.target.closest('details')) return null;
  const head = event.target.closest('.row-head');
  if (!head) return null;
  const li = head.closest('li.row');
  if (!li) return null;
  const id = li.getAttribute('data-row');
  const matches = state.rows.filter((item) => item.id === id);
  return matches.length ? { li: li, row: matches[0] } : null;
}

document.getElementById('list').addEventListener('click', (event) => {
  const hit = rowFromEvent(event);
  if (hit) toggleChart(hit.li, hit.row);
});
document.getElementById('list').addEventListener('keydown', (event) => {
  if (event.key !== 'Enter' && event.key !== ' ') return;
  const hit = rowFromEvent(event);
  if (!hit) return;
  event.preventDefault();
  toggleChart(hit.li, hit.row);
});
window.addEventListener('resize', repaintOpenCharts);
window.addEventListener('orientationchange', repaintOpenCharts);

document.getElementById('sort').addEventListener('change', (event) => {
  state.sort = event.target.value;
  writeUrlState();
  render();
});
document.getElementById('resort-search').addEventListener('input', (event) => {
  state.query = event.target.value.trim();
  writeUrlState();
  render();
});
document.getElementById('resort-search').addEventListener('keydown', (event) => {
  if (event.key !== 'Escape' || !event.target.value) return;
  event.target.value = '';
  state.query = '';
  writeUrlState();
  render();
});
document.getElementById('country-options').addEventListener('change', (event) => {
  const input = event.target.closest('input[data-country]');
  if (!input) return;
  const code = input.getAttribute('data-country');
  state.countries = state.countries.filter((item) => item !== code);
  if (input.checked) state.countries.push(code);
  state.countries.sort((a, b) => Object.keys(COUNTRIES).indexOf(a) - Object.keys(COUNTRIES).indexOf(b));
  writeUrlState();
  renderCountryFilter();
  render();
});
document.getElementById('pass-options').addEventListener('change', (event) => {
  const input = event.target.closest('input[data-pass]');
  if (!input) return;
  const slug = input.getAttribute('data-pass');
  state.passes = state.passes.filter((item) => item !== slug);
  if (input.checked) state.passes.push(slug);
  writeUrlState();
  renderPassFilter();
  render();
});
// Show/hide the whole filter bar; the choice is remembered per device in localStorage.
// The toggle sits above the panel so it stays reachable while the panel is hidden.
const FILTERS_KEY = 'snow-alert.filters-hidden';

function readFiltersHidden() {
  try {
    return window.localStorage.getItem(FILTERS_KEY) === '1';
  } catch (error) {
    return false;
  }
}

function writeFiltersHidden(hidden) {
  try {
    window.localStorage.setItem(FILTERS_KEY, hidden ? '1' : '0');
  } catch (error) { /* private mode / storage disabled: keep the in-page state only */ }
}

function activeFilterCount() {
  let count = 0;
  if (state.query) count++;
  if (state.countries.length) count++;
  if (state.passes.length) count++;
  if (state.sort !== 'score') count++;
  return count;
}

function updateToggleLabel() {
  const button = document.getElementById('toggle-filters');
  const panel = document.getElementById('filters-panel');
  if (!button || !panel) return;
  const hidden = panel.hidden;
  const active = activeFilterCount();
  button.textContent = (hidden ? 'show filters' : 'hide filters') + (active ? ' (' + active + ')' : '');
  button.setAttribute('aria-expanded', hidden ? 'false' : 'true');
}

function setFiltersHidden(hidden, persist) {
  const panel = document.getElementById('filters-panel');
  if (!panel) return;
  panel.hidden = hidden;
  if (hidden) {
    panel.querySelectorAll('details[open]').forEach((item) => { item.open = false; });
  }
  if (persist) writeFiltersHidden(hidden);
  updateToggleLabel();
}

document.getElementById('toggle-filters').addEventListener('click', () => {
  const panel = document.getElementById('filters-panel');
  setFiltersHidden(!panel.hidden, true);
});

document.getElementById('reset-filters').addEventListener('click', () => {
  state.sort = 'score';
  state.query = '';
  state.countries = [];
  state.passes = [];
  document.getElementById('sort').value = 'score';
  document.getElementById('resort-search').value = '';
  writeUrlState();
  renderCountryFilter();
  renderPassFilter();
  render();
});
// Close the dropdown and info popovers on outside click or Escape.
document.addEventListener('click', (event) => {
  ['country-filter', 'pass-filter'].forEach((id) => {
    const dropdown = document.getElementById(id);
    if (dropdown && dropdown.open && !dropdown.contains(event.target)) dropdown.open = false;
  });
  document.querySelectorAll('details.info[open]').forEach((item) => {
    if (!item.contains(event.target)) item.open = false;
  });
});
document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return;
  ['country-filter', 'pass-filter'].forEach((id) => {
    const dropdown = document.getElementById(id);
    if (dropdown) dropdown.open = false;
  });
  document.querySelectorAll('details.info[open]').forEach((item) => { item.open = false; });
});

// ---- superuser refresh -------------------------------------------------------------
// The button stays hidden unless a PocketBase superuser is already signed in to the
// dashboard on this origin (the dashboard keeps its token in localStorage). The
// endpoint requires superuser auth regardless, so hiding it is convenience, not security.
// Older SDKs use `pocketbase_auth`; current PocketBase stores one entry per auth
// collection AND per base path: `__pb_superusers__/snow-alert/_` under a subpath, or
// `__pb_superusers__/_` at the root. Collect them all, most specific to this page first,
// so a stale root entry cannot shadow the valid subpath one.
function superuserAuthKeys() {
  const path = window.location.pathname || '/';
  const keys = [];
  const rank = (key) => {
    if (key.indexOf('__pb_superusers__/') === 0 && path.indexOf(key.slice('__pb_superusers__'.length, key.lastIndexOf('/')) + '/') === 0) return 0;
    if (key.indexOf('__pb_superusers__/') === 0) return 1;
    return 2;
  };
  const add = (key) => {
    if (key && keys.indexOf(key) === -1) keys.push(key);
  };
  ['pocketbase_auth', '__pb_superusers__/_'].forEach(add);
  try {
    for (let i = 0; i < window.localStorage.length; i++) add(window.localStorage.key(i));
  } catch (error) { /* storage disabled: try the known keys only */ }
  return keys
    .filter((key) => key === 'pocketbase_auth' || key.indexOf('__pb_superusers__/') === 0)
    .sort((a, b) => rank(a) - rank(b) || b.length - a.length);
}

function readAuthEntries() {
  const entries = [];
  try {
    const keys = superuserAuthKeys();
    for (let i = 0; i < keys.length; i++) {
      const raw = window.localStorage.getItem(keys[i]);
      if (!raw) continue;
      const auth = JSON.parse(raw);
      if (auth && typeof auth.token === 'string' && auth.token) entries.push({ key: keys[i], auth: auth });
    }
  } catch (error) { /* unreadable / malformed entry: treat as signed out */ }
  return entries;
}

// Persist a refreshed token back into the dashboard's localStorage entry so the next
// click (and the dashboard) keep working.
function saveAuthToken(entry, token) {
  if (!entry || !token) return;
  try {
    entry.auth.token = token;
    window.localStorage.setItem(entry.key, JSON.stringify(entry.auth));
  } catch (error) { /* storage disabled: token stays in memory for this page */ }
}

// Superuser tokens expire and the dashboard refreshes them on its own schedule. Validate
// (and renew) the stored token before showing the button, so a non-superuser or expired
// session never sees it. Returns the fresh token, or '' if not a valid superuser session.
async function refreshSuperuserToken(token) {
  try {
    const res = await fetch(appUrl('api/collections/_superusers/auth-refresh'), {
      method: 'POST',
      headers: { Accept: 'application/json', Authorization: token },
    });
    if (!res.ok) return '';
    const data = await res.json().catch(() => ({}));
    return typeof data.token === 'string' ? data.token : '';
  } catch (error) {
    return '';
  }
}

function setRefreshVisible(visible) {
  const button = document.getElementById('refresh-run');
  if (button) button.hidden = !visible;
}

// Human-readable summary of POST /api/snow/refresh, shown in the status bar.
function describeRefresh(data) {
  if (!data || typeof data !== 'object') return 'refreshed';
  if (data.status === 'skipped') {
    return 'skipped: ' + (data.message || ('last ok run ' + data.minutesSinceLast + ' min ago'));
  }
  const parts = [];
  if (data.referenceTime) parts.push('run ' + data.referenceTime);
  if (data.ranked !== undefined) parts.push(data.ranked + ' resorts ranked');
  if (data.apiCalls !== undefined) parts.push(data.apiCalls + ' API calls');
  if (data.errors !== undefined) parts.push(data.errors + ' error(s)');
  if (data.top) parts.push('top ' + data.top.name + ' (' + fmt(data.top.score) + ')');
  return (data.status || 'refreshed') + (parts.length ? ': ' + parts.join(', ') : '');
}

function postRefresh(token) {
  // ?force=1 bypasses the 150 min minimum-interval guard: the click is an explicit run.
  return fetch(appUrl('api/snow/refresh?force=1'), {
    method: 'POST',
    headers: { Accept: 'application/json', Authorization: token },
  });
}

function setupRefresh() {
  const button = document.getElementById('refresh-run');
  if (!button) return;
  let token = '';
  let entry = null;
  const entries = readAuthEntries();
  if (!entries.length) {
    setRefreshVisible(false);
    return;
  }
  // Validate the candidate tokens one by one until one is a live superuser session.
  (async () => {
    for (let i = 0; i < entries.length; i++) {
      const fresh = await refreshSuperuserToken(entries[i].auth.token);
      if (fresh) {
        entry = entries[i];
        token = fresh;
        saveAuthToken(entry, fresh);
        setRefreshVisible(true);
        return;
      }
    }
    setRefreshVisible(false);
  })();
  button.addEventListener('click', async () => {
    if (!token) {
      setRefreshVisible(false);
      return;
    }
    button.disabled = true;
    setStatus('refreshing…');
    try {
      let res = await postRefresh(token);
      if (res.status === 401 || res.status === 403) {
        // Token expired between page load and click: renew once and retry.
        const fresh = await refreshSuperuserToken(token);
        if (!fresh) {
          setRefreshVisible(false);
          token = '';
          setStatus('refresh needs a superuser session');
          return;
        }
        token = fresh;
        saveAuthToken(entry, fresh);
        res = await postRefresh(token);
        if (res.status === 401 || res.status === 403) {
          setRefreshVisible(false);
          token = '';
          setStatus('refresh needs a superuser session');
          return;
        }
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.message || ('refresh -> ' + res.status));
      const summary = describeRefresh(data);
      if (data.status !== 'skipped') await load();
      setStatus(summary);
    } catch (error) {
      setStatus('error: ' + error.message);
    } finally {
      button.disabled = false;
    }
  });
}

readUrlState();
setFiltersHidden(readFiltersHidden(), false);
setupRefresh();
load().catch((error) => setStatus('error: ' + error.message));
subscribe();
document.addEventListener('visibilitychange', revalidate);
window.addEventListener('focus', revalidate);
window.addEventListener('online', revalidate);
