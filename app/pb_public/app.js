// Reads the latest successful run through the PocketBase REST API and renders it.
// No build step, no framework: the ranking module already produced every number shown.

// Relative on purpose: the page must work both at / and under a subpath such as
// example.com/snow-alert/ (nginx strips the prefix, see deploy/nginx/snow-alert.conf).
// All URLs therefore need a trailing slash on the page URL; nginx redirects /snow-alert -> /snow-alert/.
const API = 'api/collections';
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
    get(`${API}/rankings/records?perPage=200&sort=position&filter=${encodeURIComponent(`run = "${run.id}"`)}`),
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
      el('span', { title: 'fresh snow over the next 1 / 2 / 3 days (24 / 48 / 72 hourly steps)' }, [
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
      infoEl([
        el('p', { text: 'New-snow numbers come from the deterministic Open-Meteo forecast of the national model for the resort country (snowfall water equivalent × SLR).' }),
        el('ul', {}, [
          el('li', { text: 'Next 1 / 2 / 3 days — fresh snow summed over the next 24 / 48 / 72 hourly steps; hours past the national model horizon come from DWD ICON.' }),
          el('li', { text: 'snow line vs base — mean modelled snow line over 2 days against the resort base altitude. Base ≈ line is marginal; 200 m above gets full credit, 400 m below gets none.' }),
          el('li', { text: 'slr — snow-to-liquid ratio, cm snow per mm water, derived from the mean temperature over the next day and clamped to 0.7–1.5.' }),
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
    list.appendChild(el('li', { class: 'row' }, [
      el('div', { class: 'row-head' }, [
        el('span', { class: 'pos', text: String(index + 1) }),
        el('span', { class: 'name', text: row.resort_name || 'unknown' }),
        flagEl(row.country),
        badges,
        el('span', { class: 'score-group' }, [
          confBadge,
          confHelp,
          el('span', { class: 'score', text: fmt(row.score), title: 'weighted score, 0-100' }),
        ]),
      ]),
      numbers,
      details,
    ]));
  });
}

// Realtime: a new run inserted by the cron job reloads the list, no polling.
function subscribe() {
  if (!window.EventSource) return;
  const source = new EventSource('api/realtime');
  source.addEventListener('PB_CONNECT', (event) => {
    const data = JSON.parse(event.data);
    fetch('api/realtime', {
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

readUrlState();
setFiltersHidden(readFiltersHidden(), false);
load().catch((error) => setStatus('error: ' + error.message));
subscribe();
document.addEventListener('visibilitychange', revalidate);
window.addEventListener('focus', revalidate);
window.addEventListener('online', revalidate);
