# Shortcuts for running Sentinel on the server. `make` (no arguments) lists them.
# Run from the repo folder. Needs `make` (sudo apt install make) and docker compose.
# --env-file .env: where compose finds the settings it hands to each service (deploy/README.md "Which service gets which settings").
# Which groups of services run besides the core is the line COMPOSE_PROFILES of .env (deploy/README.md "Optional profiles"): compose reads it itself,
# so a command typed by hand acts on the same services as these shortcuts. The Postgres for someone who has no database is `make db`.
C = docker compose --env-file .env -f deploy/docker-compose.yml
.DEFAULT_GOAL := help
.PHONY: help ps status logs errors db migrate deploy restart stop start down report report-date weekly weekly-date load

help: ## this list
	@echo 'Sentinel. Usage: make <command>   (s=<service> picks one; services: rss gdelt hn arxiv wikinews gmw anthropic alignment swpc text analyze watch api report · reddit signals filter-shadow · twitter · chan · forums · asks research novelty places · mcp · migrate)'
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

db: ## start the Postgres that comes with compose, and wait until it is ready (only if you have no database of your own)
	$(C) up -d --wait db

migrate: ## which migrations are waiting; asks before applying them
	$(C) run --build --rm --no-deps migrate pnpm -s db:migrate

restart: ## restart a service:  make restart s=rss
	$(C) restart $(s)

stop: ## stop a service:  make stop s=analyze
	$(C) stop $(s)

start: ## start a stopped service:  make start s=analyze
	$(C) start $(s)

down: ## stop everything of ours (only the compose project `sentinel`; not the Postgres of `make db`)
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
