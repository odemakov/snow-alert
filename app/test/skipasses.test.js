// Ski-pass seed guards: pure data checks, no PocketBase, no network.
// Run: docker compose run --rm test  (or: node --test from app/)

const test = require('node:test');
const assert = require('node:assert/strict');

const resorts = require('../pb_hooks/lib/resorts.js').all();
const passes = require('../pb_hooks/lib/skipasses.js').all();

const resortSlugs = {};
for (const r of resorts) resortSlugs[r.slug] = true;

test('pass catalogue is non-empty with unique, schema-safe slugs', () => {
  assert.ok(passes.length >= 5, 'expected the popular Alpine passes, got ' + passes.length);
  const seen = {};
  for (const p of passes) {
    assert.match(p.slug, /^[a-z0-9]+(-[a-z0-9]+)*$/, 'bad slug: ' + p.slug);
    assert.ok(p.slug.length <= 60, 'slug too long: ' + p.slug);
    assert.ok(!seen[p.slug], 'duplicate slug: ' + p.slug);
    seen[p.slug] = true;
  }
});

test('pass fields are present and fit the schema', () => {
  for (const p of passes) {
    assert.ok(p.name.trim().length > 0 && p.name.length <= 120, 'bad name for ' + p.slug);
    assert.ok(typeof p.countries === 'string' && p.countries.length <= 20, p.slug + ': bad countries');
    assert.match(p.website, /^https:\/\//, p.slug + ': website must be https');
    assert.ok(p.website.length <= 200, p.slug + ': website too long');
    assert.equal(typeof p.notes, 'string');
    assert.ok(p.notes.length > 0 && p.notes.length <= 500, p.slug + ': bad notes');
  }
});

test('every pass covers at least two catalogue resorts', () => {
  for (const p of passes) {
    assert.ok(p.resorts.length >= 2, p.slug + ': only ' + p.resorts.length + ' resort(s)');
  }
});

test('pass membership points at real resorts, without duplicates', () => {
  for (const p of passes) {
    const seen = {};
    for (const slug of p.resorts) {
      assert.ok(resortSlugs[slug], p.slug + ': unknown resort slug ' + slug);
      assert.ok(!seen[slug], p.slug + ': duplicate resort ' + slug);
      seen[slug] = true;
    }
  }
});
