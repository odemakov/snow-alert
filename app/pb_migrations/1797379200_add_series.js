/// <reference path="../pb_data/types.d.ts" />

// Hourly series behind each ranked row: one record per run x resort, 72 hourly values per
// variable, so the chart on the list page can draw what the row's numbers are made of
// without a second API call. The initial migration stays untouched: this is additive.
//
// Size: ~4 KB per resort, ~700 KB per run. The collector keeps only the newest 3 runs of
// series (rankings keep 48 runs), pruned separately in pb_hooks/lib/collector.js.

migrate((app) => {
  const runs = app.findCollectionByNameOrId('runs');
  const resorts = app.findCollectionByNameOrId('resorts');

  const series = new Collection({
    type: 'base',
    name: 'series',
    // public, like rankings: the page reads one record per tapped row, no auth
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
        required: true,
        collectionId: resorts.id,
        maxSelect: 1,
        cascadeDelete: true,
      },
      // first hour of the series, UTC; the chart derives every other hour from it
      { name: 'start', type: 'date' },
      // { model, fallback, sf_mm, slr, snow_cm, rain_mm, snowlmt_m, t2m_c, gust_ms,
      //   filled: {...}, ens: { model, members, p10_cm, p50_cm, p90_cm } }
      { name: 'hours', type: 'json', maxSize: 200000 },
    ],
    indexes: [
      'CREATE UNIQUE INDEX idx_series_run_resort ON series (run, resort)',
    ],
  });
  app.save(series);
}, (app) => {
  app.delete(app.findCollectionByNameOrId('series'));
});
