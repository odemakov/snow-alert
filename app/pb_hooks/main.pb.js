/// <reference path="../pb_data/types.d.ts" />

// Wiring only. Logic lives in pb_hooks/lib/*.js so it can be required per handler
// (PocketBase serialises each handler into its own isolated context).

// Hourly refresh, five minutes past the hour. New NWP v2 run every 3 h, so two ticks in
// three exit via the reference_time dedupe (D4). Trigger it by hand from
// Dashboard > Settings > Crons, or POST /api/snow/refresh as a superuser.
cronAdd('refresh', '5 * * * *', () => {
  const collector = require(`${__hooks}/lib/collector.js`);
  collector.run($app, { trigger: 'cron' });
});

routerAdd('GET', '/api/snow/latest', (e) => {
  const runs = $app.findRecordsByFilter('runs', 'status = "ok"', '-finished_at', 1, 0);
  if (!runs.length) {
    return e.json(200, { run: null, rankings: [] });
  }
  const run = runs[0];
  const rankings = $app.findRecordsByFilter('rankings', 'run = {:run}', 'position', 200, 0, {
    run: run.id,
  });
  const rows = [];
  for (let i = 0; i < rankings.length; i++) rows.push(rankings[i].publicExport());
  return e.json(200, {
    run: {
      id: run.id,
      reference_time: run.getString('reference_time'),
      ensemble_reference_time: run.getString('ensemble_reference_time'),
      finished_at: String(run.get('finished_at')),
      resorts_ranked: run.getInt('resorts_ranked'),
      errors: run.get('errors'),
    },
    rankings: rows,
  });
});

routerAdd('POST', '/api/snow/refresh', (e) => {
  const collector = require(`${__hooks}/lib/collector.js`);
  // ?force=0 leaves the reference_time dedupe in place, for testing the cron path by hand
  const force = e.request.url.query().get('force') !== '0';
  try {
    const result = collector.run($app, { trigger: 'manual', force: force });
    return e.json(200, result);
  } catch (error) {
    // goja gives up the message here; without this the client only sees a bare 400
    const message = error && error.message ? error.message : String(error);
    console.log('[snow-alert] refresh failed: ' + message);
    return e.json(500, { message: message });
  }
}, $apis.requireSuperuserAuth());
