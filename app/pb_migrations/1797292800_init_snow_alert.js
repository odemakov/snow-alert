/// <reference path="../pb_data/types.d.ts" />

// Initial schema for the v1 single-binary app. One migration on purpose: the app was
// never deployed, so there is no history to replay. Earlier development migrations were
// folded in here (drive_minutes never existed in production; country, passes and
// skipasses are part of the first schema; the seed catalogue and pass links are applied
// in one go instead of being patched row by row).
//
// Collections:
//   skipasses: multi-resort pass list, seeded from pb_hooks/lib/skipasses.js.
//   resorts:   Alpine catalogue, seeded from pb_hooks/lib/resorts.js, linked to passes.
//   runs:      one row per hourly refresh, including skipped and failed ones.
//   rankings:  one row per resort per run, carrying the full factor breakdown and the
//              denormalised country/passes fields the list page filters on.

migrate((app) => {
  const passesSeed = require(`${__hooks}/lib/skipasses.js`).all();
  const resortsSeed = require(`${__hooks}/lib/resorts.js`).all();

  // skipasses first: resorts.passes is a relation to it.
  const skipasses = new Collection({
    type: 'base',
    name: 'skipasses',
    listRule: '',
    viewRule: '',
    fields: [
      { name: 'created', type: 'autodate', onCreate: true, onUpdate: false },
      { name: 'updated', type: 'autodate', onCreate: true, onUpdate: true },
      { name: 'slug', type: 'text', required: true, max: 60 },
      { name: 'name', type: 'text', required: true, max: 120 },
      { name: 'countries', type: 'text', max: 20 },
      { name: 'website', type: 'url', max: 200 },
      { name: 'enabled', type: 'bool' },
      { name: 'notes', type: 'text', max: 500 },
    ],
    indexes: [
      'CREATE UNIQUE INDEX idx_skipasses_slug ON skipasses (slug)',
      'CREATE INDEX idx_skipasses_enabled ON skipasses (enabled)',
    ],
  });
  app.save(skipasses);

  const resorts = new Collection({
    type: 'base',
    name: 'resorts',
    listRule: '',
    viewRule: '',
    fields: [
      { name: 'created', type: 'autodate', onCreate: true, onUpdate: false },
      { name: 'updated', type: 'autodate', onCreate: true, onUpdate: true },
      { name: 'slug', type: 'text', required: true, max: 60 },
      { name: 'name', type: 'text', required: true, max: 120 },
      { name: 'region', type: 'text', max: 80 },
      { name: 'country', type: 'text', max: 2 },
      { name: 'lat', type: 'number', required: true },
      { name: 'lon', type: 'number', required: true },
      { name: 'base_m', type: 'number' },
      { name: 'peak_m', type: 'number' },
      { name: 'enabled', type: 'bool' },
      { name: 'notes', type: 'text', max: 500 },
      {
        name: 'passes',
        type: 'relation',
        collectionId: skipasses.id,
        maxSelect: 99,
        cascadeDelete: false,
      },
    ],
    indexes: [
      'CREATE UNIQUE INDEX idx_resorts_slug ON resorts (slug)',
      'CREATE INDEX idx_resorts_enabled ON resorts (enabled)',
    ],
  });
  app.save(resorts);

  const runs = new Collection({
    type: 'base',
    name: 'runs',
    listRule: '',
    viewRule: '',
    fields: [
      { name: 'created', type: 'autodate', onCreate: true, onUpdate: false },
      { name: 'updated', type: 'autodate', onCreate: true, onUpdate: true },
      { name: 'triggered_by', type: 'text', max: 20 },
      { name: 'started_at', type: 'date' },
      { name: 'finished_at', type: 'date' },
      { name: 'reference_time', type: 'text', max: 40 },
      { name: 'ensemble_reference_time', type: 'text', max: 40 },
      {
        name: 'status',
        type: 'select',
        maxSelect: 1,
        values: ['ok', 'error', 'skipped'],
      },
      { name: 'resorts_total', type: 'number' },
      { name: 'resorts_ranked', type: 'number' },
      { name: 'datapoint_count', type: 'number' },
      { name: 'errors', type: 'json', maxSize: 200000 },
    ],
    // no system columns in indexes here: PB creates indexes before `created` exists
    indexes: ['CREATE INDEX idx_runs_status ON runs (status)'],
  });
  app.save(runs);

  const rankings = new Collection({
    type: 'base',
    name: 'rankings',
    listRule: '',
    viewRule: '',
    fields: [
      { name: 'created', type: 'autodate', onCreate: true, onUpdate: false },
      { name: 'updated', type: 'autodate', onCreate: true, onUpdate: true },
      {
        name: 'run',
        type: 'relation',
        required: true,
        collectionId: runs.id,
        maxSelect: 1,
        cascadeDelete: true,
      },
      {
        name: 'resort',
        type: 'relation',
        collectionId: resorts.id,
        maxSelect: 1,
        cascadeDelete: true,
      },
      { name: 'resort_name', type: 'text', max: 120 },
      { name: 'country', type: 'text', max: 2 },
      { name: 'position', type: 'number' },
      { name: 'score', type: 'number' },
      { name: 'snow24_cm', type: 'number' },
      { name: 'snow48_cm', type: 'number' },
      { name: 'snow_full_cm', type: 'number' },
      { name: 'p10_cm', type: 'number' },
      { name: 'p50_cm', type: 'number' },
      { name: 'p90_cm', type: 'number' },
      { name: 'snowline_m', type: 'number' },
      { name: 'slr', type: 'number' },
      { name: 'passes', type: 'json', maxSize: 20000 },
      {
        name: 'confidence',
        type: 'select',
        maxSelect: 1,
        values: ['high', 'medium', 'low', 'unknown'],
      },
      { name: 'stale_hours', type: 'number' },
      { name: 'stale', type: 'bool' },
      { name: 'factors', type: 'json', maxSize: 200000 },
    ],
    indexes: [
      'CREATE INDEX idx_rankings_run_score ON rankings (run, score)',
      'CREATE INDEX idx_rankings_run_position ON rankings (run, position)',
    ],
  });
  app.save(rankings);

  // Seed passes.
  const passIdBySlug = {};
  for (let i = 0; i < passesSeed.length; i++) {
    const p = passesSeed[i];
    const rec = new Record(skipasses);
    rec.set('slug', p.slug);
    rec.set('name', p.name);
    rec.set('countries', p.countries);
    rec.set('website', p.website);
    rec.set('enabled', true);
    rec.set('notes', p.notes);
    app.save(rec);
    passIdBySlug[p.slug] = rec.id;
  }

  // Resort membership, grouped per resort so each row is saved once.
  const passSlugsByResort = {};
  for (let i = 0; i < passesSeed.length; i++) {
    const p = passesSeed[i];
    for (let j = 0; j < p.resorts.length; j++) {
      const slug = p.resorts[j];
      if (!passSlugsByResort[slug]) passSlugsByResort[slug] = [];
      passSlugsByResort[slug].push(p.slug);
    }
  }

  // Seed resorts, with their pass relations already set.
  for (let i = 0; i < resortsSeed.length; i++) {
    const r = resortsSeed[i];
    const rec = new Record(resorts);
    rec.set('slug', r.slug);
    rec.set('name', r.name);
    rec.set('region', r.region || '');
    rec.set('country', r.country);
    rec.set('lat', r.lat);
    rec.set('lon', r.lon);
    rec.set('base_m', r.baseM);
    rec.set('peak_m', r.peakM);
    rec.set('enabled', true);
    rec.set('notes', r.notes || 'coordinates unverified');

    const passSlugs = passSlugsByResort[r.slug] || [];
    const passIds = [];
    for (let j = 0; j < passSlugs.length; j++) {
      const passId = passIdBySlug[passSlugs[j]];
      if (passId) passIds.push(passId);
    }
    rec.set('passes', passIds);
    app.save(rec);
  }
}, (app) => {
  app.delete(app.findCollectionByNameOrId('rankings'));
  app.delete(app.findCollectionByNameOrId('runs'));
  app.delete(app.findCollectionByNameOrId('resorts'));
  app.delete(app.findCollectionByNameOrId('skipasses'));
});
