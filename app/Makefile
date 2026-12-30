.PHONY: up down test logs migrate shell refresh install smoke

PB := docker compose run --rm --entrypoint /pb/pocketbase pb

# Start the app: applies migrations, registers the cron job, serves pb_public on :8090.
up:
	docker compose up -d --build pb

down:
	docker compose down

test:
	docker compose run --rm test

logs:
	docker compose logs -f pb

# PocketBase CLI inside the container: migrate up|down|create "name", superuser create ...
migrate:
	$(PB) migrate up

shell:
	docker compose exec pb /bin/sh

# Force an immediate fetch instead of waiting for the hourly cron tick.
# Logs in as a superuser, then POST /api/snow/refresh. Override the defaults per call or via env:
#   make refresh PB_EMAIL=me@example.com PB_PASSWORD=secret PB_URL=https://example.com/snow-alert
#   make refresh FORCE=0      # keep the 150 min guard, like the cron does
# Each forced fetch costs ~870 (weighted) of the 10k/day free Open-Meteo calls.
PB_URL ?= http://localhost:8090
PB_EMAIL ?= admin@example.com
PB_PASSWORD ?= qweqweqwe1
FORCE ?= 1

refresh:
	@token=$$(curl -sf -X POST '$(PB_URL)/api/collections/_superusers/auth-with-password' \
		-H 'Content-Type: application/json' \
		-d '{"identity":"$(PB_EMAIL)","password":"$(PB_PASSWORD)"}' \
		| sed -n 's/.*"token":"\([^"]*\)".*/\1/p'); \
	if [ -z "$$token" ]; then echo "login failed for $(PB_EMAIL) at $(PB_URL) (is PocketBase up? see make install)" >&2; exit 1; fi; \
	curl -sS -X POST '$(PB_URL)/api/snow/refresh?force=$(FORCE)' -H "Authorization: $$token" \
		-w '\nHTTP %{http_code}\n'

# First-run helper: create the superuser for the dashboard.
install:
	$(PB) superuser create admin@example.com changeme123
