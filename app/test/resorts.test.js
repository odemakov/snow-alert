// Seed catalogue guards. Pure data checks: no PocketBase, no network.
// Run: docker compose run --rm test  (or: node --test from app/)

const test = require('node:test');
const assert = require('node:assert/strict');

const resorts = require('../pb_hooks/lib/resorts.js');
const rows = resorts.all();

const COUNTRIES = ['CH', 'FR', 'AT', 'IT', 'DE', 'LI'];

test('catalogue is non-empty and well inside the Geosphere chunk budget', () => {
  assert.ok(rows.length >= 100, 'expected the snowstash Alps catalogue, got ' + rows.length);
  assert.ok(rows.length <= 200, 'ranking page caps at 200 rows, got ' + rows.length);
});

test('slugs are unique, lowercase-hyphen and fit the schema', () => {
  const seen = {};
  for (const r of rows) {
    assert.match(r.slug, /^[a-z0-9]+(-[a-z0-9]+)*$/, 'bad slug: ' + r.slug);
    assert.ok(r.slug.length <= 60, 'slug too long: ' + r.slug);
    assert.ok(!seen[r.slug], 'duplicate slug: ' + r.slug);
    seen[r.slug] = true;
  }
});

test('names are clean text, not empty, no zero-width characters, fits the schema', () => {
  for (const r of rows) {
    assert.ok(r.name.trim().length > 0, 'empty name for ' + r.slug);
    assert.ok(r.name.length <= 120, 'name too long: ' + r.name);
    assert.ok(r.name.indexOf('\u200b') === -1, 'zero-width space in: ' + r.name);
    assert.equal(r.name, r.name.trim());
  }
});

test('country codes are Alpine and region is a plain string', () => {
  for (const r of rows) {
    assert.ok(COUNTRIES.includes(r.country), r.slug + ': bad country ' + r.country);
    assert.equal(typeof r.region, 'string');
    assert.ok(r.region.length <= 80);
    assert.ok(typeof r.notes === 'string' && r.notes.length > 0 && r.notes.length <= 500);
  }
});

test('coordinates sit in the Alps box and elevations are plausible', () => {
  for (const r of rows) {
    assert.ok(r.lat >= 43.8 && r.lat <= 48.3, r.slug + ': lat out of Alps box: ' + r.lat);
    assert.ok(r.lon >= 5.8 && r.lon <= 16.6, r.slug + ': lon out of Alps box: ' + r.lon);
    assert.ok(r.baseM >= 400 && r.baseM <= 3000, r.slug + ': baseM suspicious: ' + r.baseM);
    assert.ok(r.peakM > r.baseM, r.slug + ': peakM must exceed baseM');
    assert.ok(r.peakM <= 4000, r.slug + ': peakM suspicious: ' + r.peakM);
  }
});
