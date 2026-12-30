/// <reference path="../pb_data/types.d.ts" />

// Wind direction as degrees (meteorological: where the wind blows from) at the windiest
// hour of the next 24 h, so the list row can draw a wind arrow. Additive on top of
// 1797465600_add_wind.js; the hourly series carries wdir_deg under series.hours.

migrate((app) => {
  const rankings = app.findCollectionByNameOrId('rankings');
  rankings.fields.add(new NumberField({ name: 'wind_dir_deg' }));
  app.save(rankings);
}, (app) => {
  const rankings = app.findCollectionByNameOrId('rankings');
  rankings.fields.removeByName('wind_dir_deg');
  app.save(rankings);
});
