/// <reference path="../pb_data/types.d.ts" />

// Wind becomes a scoring factor and a public API field: sustained 10 m wind and 10 m gusts,
// as the peak over the next 24 h in m/s. Additive, so the initial schema stays untouched.
// The per-hour series already carried gust_ms; the collector now also stores wind_ms under
// series.hours (JSON, no schema change needed there).

migrate((app) => {
  const rankings = app.findCollectionByNameOrId('rankings');
  rankings.fields.add(new NumberField({ name: 'wind_speed_ms' }));
  rankings.fields.add(new NumberField({ name: 'wind_gust_ms' }));
  app.save(rankings);
}, (app) => {
  const rankings = app.findCollectionByNameOrId('rankings');
  rankings.fields.removeByName('wind_speed_ms');
  rankings.fields.removeByName('wind_gust_ms');
  app.save(rankings);
});
