# Deploy Snow Alert (PocketBase + nginx + systemd)

Examples: one systemd unit, two nginx configs (subpath and whole-domain).

```
deploy/systemd/snow-alert.service   PocketBase as a systemd service on 127.0.0.1:8090
deploy/nginx/snow-alert.conf        serve under https://example.com/snow-alert/
deploy/nginx/snow-alert-root.conf   serve at https://snow.example.com/
deploy/README.md                    this file
```

## Subpath support (e.g. `example.com/snow-alert/`)

PocketBase has no base-path option, so the prefix is handled outside it:

1. nginx `proxy_pass http://127.0.0.1:8090/;` — the trailing slash strips `/snow-alert/`
   before PocketBase sees the request. `/snow-alert/api/collections/...` becomes
   `/api/collections/...`.
2. `pb_public/index.html` and `pb_public/app.js` use **relative** URLs (`app.js`,
   `api/collections`, `api/realtime`), so the browser resolves them under `/snow-alert/`.
3. nginx redirects `/snow-alert` (no slash) to `/snow-alert/` — without the trailing slash
   the relative URLs would resolve against `/`.

Realtime (`api/realtime`, Server-Sent Events) needs `proxy_buffering off` and a long
`proxy_read_timeout`; both configs set them.

The dashboard stays reachable at `/snow-alert/_/`. Its own assets are relative, but if a
PocketBase upgrade breaks the dashboard under a subpath, use SSH port forwarding
(`ssh -L 8090:127.0.0.1:8090 host`) and open `http://localhost:8090/_/` instead of exposing
it publicly. Either way, restrict `/_/` and `/api/` in nginx if the app is public.

## Install on the server

```bash
# 1. user + directories
sudo useradd --system --home /opt/snow-alert --shell /usr/sbin/nologin snow-alert
sudo mkdir -p /opt/snow-alert/pb_data

# 2. PocketBase binary (same version as app/Dockerfile)
# Official releases: https://ganigeorgiev.com/pocketbase/pocketbase (not GitHub)
PB_VERSION=0.43.3
cd /tmp
curl -fsSL -o "pocketbase_${PB_VERSION}_linux_amd64.zip" \
  "https://ganigeorgiev.com/meta/pocketbase/pocketbase/download/v${PB_VERSION}/pocketbase_${PB_VERSION}_linux_amd64.zip"
unzip -o pocketbase_${PB_VERSION}_linux_amd64.zip pocketbase -d /tmp/pb
sudo install -o root -g root -m 0755 /tmp/pb/pocketbase /opt/snow-alert/pocketbase

# 3. app files (hooks, migrations, public) — from this repo checkout
sudo cp -r app/pb_hooks app/pb_migrations app/pb_public /opt/snow-alert/
sudo mkdir -p /opt/snow-alert/pb_data
sudo chown -R snow-alert:snow-alert /opt/snow-alert

# 4. systemd
sudo cp deploy/systemd/snow-alert.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now snow-alert
systemctl status snow-alert --no-pager

# 5. nginx (pick one config)
sudo cp deploy/nginx/snow-alert.conf /etc/nginx/sites-available/
sudo ln -s /etc/nginx/sites-available/snow-alert.conf /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx

# 6. TLS (creates/edits the server blocks and certificates)
sudo certbot --nginx -d example.com -d www.example.com

# 7. first-run superuser for the dashboard
sudo -u snow-alert /opt/snow-alert/pocketbase superuser create admin@example.com 'strong-password' \
  --dir=/opt/snow-alert/pb_data
```

## Smoke checks

```bash
curl -sI https://example.com/snow-alert/ | head -1                 # 200, text/html
curl -s  https://example.com/snow-alert/app.js | head -3           # JS, API is relative
curl -s  https://example.com/snow-alert/api/snow/latest | head -c 200   # JSON, no auth
curl -sN https://example.com/snow-alert/api/realtime | head -c 200      # SSE stream stays open
journalctl -u snow-alert -f                                       # cron ticks + refresh errors
```

Then trigger one refresh from the dashboard, or:

```bash
TOKEN=$(curl -s -X POST https://example.com/snow-alert/api/collections/_superusers/auth-with-password \
  -H 'Content-Type: application/json' \
  -d '{"identity":"admin@example.com","password":"strong-password"}' | jq -r .token)
curl -s -X POST https://example.com/snow-alert/api/snow/refresh -H "Authorization: $TOKEN" | jq
```

## Caveats

- The hourly refresh tick (`cronAdd` in `pb_hooks/main.pb.js`) runs inside the systemd service;
  there is no separate timer. Do not scale this unit to more than one instance — two
  PocketBase processes would share one SQLite file.
- `pb_data/` holds the only state. Back it up (dashboard backup or copying `pb_data/` while
  stopped); `runs`, `rankings` and `resorts` survive a redeploy.
- Code updates: copy new `pb_hooks/`, `pb_migrations/`, `pb_public/`, then
  `sudo systemctl restart snow-alert`.
- The unit's `ProtectSystem=strict` keeps everything read-only except `pb_data/` and
  `pb_migrations/`.
