# Shortcuts for running Sentinel on the server. `make` (no arguments) lists them.
# Run from the repo folder. Needs `make` (sudo apt install make) and docker compose.
# --env-file .env: where compose finds the settings it hands to each service (deploy/README.md "Which service gets which settings").
# The five --profile: every service, also those that a plain `docker compose up` leaves out (deploy/README.md "What starts").
# Not the profile `db`, the Postgres for someone who has no database.
C = docker compose --env-file .env -f deploy/docker-compose.yml --profile reddit --profile twitter --profile chan --profile forums --profile research
.DEFAULT_GOAL := help
.PHONY: help ps status logs errors migrate deploy restart stop start down report report-date weekly weekly-date load

help: ## this list
	@echo 'Sentinel. Usage: make <command>   (s=<service> picks one; services: rss gdelt hn arxiv wikinews gmw anthropic swpc text analyze watch api report · reddit signals filter-shadow · twitter · chan · forums · asks research novelty places · migrate)'
	@echo
	@grep -E '^[a-zA-Z_-]+:.*## ' $(MAKEFILE_LIST) | awk -F':.*## ' '{printf "  make %-12s %s\n", $$1, $$2}'

ps: ## what is running
	$(C) ps

status: ## how analysis is going: the queue, the spend, the latest digests, what failed
	$(C) exec analyze pnpm -s analyze:status

logs: ## follow a service's logs:  make logs s=analyze
	$(C) logs -f --tail 50 $(s)

errors: ## the problems in a service's logs:  make errors s=analyze
	$(C) logs --tail 2000 $(s) | grep -iE 'fail|error|429|released|bad answer' | tail -40

deploy: ## git pull, rebuild, ask about waiting migrations, restart:  make deploy s=analyze  (no s = everything)
	git pull
	$(C) build $(if $(s),migrate $(s))
	$(C) run --rm --no-deps migrate pnpm -s db:migrate
	$(C) up -d --build $(s)

migrate: ## which migrations are waiting; asks before applying them
	$(C) run --build --rm --no-deps migrate pnpm -s db:migrate

restart: ## restart a service:  make restart s=rss
	$(C) restart $(s)

stop: ## stop a service:  make stop s=analyze
	$(C) stop $(s)

start: ## start a stopped service:  make start s=analyze
	$(C) start $(s)

down: ## stop everything of ours (only the compose project `sentinel`; not the Postgres of the profile `db`)
	$(C) down

report: ## make the report of the day that last ended, now
	$(C) exec analyze pnpm -s analyze:report

report-date: ## make the report of a past day:  make report-date d=2026-10-08
	$(C) exec analyze pnpm -s analyze:report -- --date $(d)

weekly: ## make the weekly report of the week that last ended, now
	$(C) exec analyze pnpm -s analyze:weekly

weekly-date: ## make the weekly report of the 7 days ending on a date:  make weekly-date d=2026-10-09
	$(C) exec analyze pnpm -s analyze:weekly -- --date $(d)

load: ## is the server busy? load, memory, per-container CPU
	uptime
	free -h
	docker stats --no-stream
