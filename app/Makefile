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
# Needs a superuser token: see README "manual refresh".
refresh:
	@echo "POST /api/snow/refresh as a superuser (see README)"

# First-run helper: create the superuser for the dashboard.
install:
	$(PB) superuser create admin@example.com changeme123
