# Single-host deployment. scripts/deploy/lib.sh selects Compose services from .env.
SHELL := /bin/bash
.DEFAULT_GOAL := help

DEPLOY  := scripts/deploy
COMPOSE := $(DEPLOY)/compose.sh

.PHONY: help doctor up down restart logs ps build pull upgrade backup restore psql dev test test-pg

help: ## Show these commands and first install steps
	@awk 'BEGIN{FS=":.*##"} /^[a-zA-Z_-]+:.*##/{printf "  \033[36m%-10s\033[0m %s\n",$$1,$$2}' $(MAKEFILE_LIST)
	@echo
	@echo "  First deployment: cp .env.example .env → edit it → make build up"
	@echo "  If the server cannot build images: set RESLOPE_API_IMAGE and RESLOPE_WEB_IMAGE in .env → make pull up"

doctor: ## Check .env, Docker, ports and directories and show selected services
	@$(DEPLOY)/doctor.sh

up: doctor ## Run doctor, then wait up to 120 seconds for the API, web and gateway
	@$(COMPOSE) up --detach --wait --wait-timeout 120 --no-build --remove-orphans

down: ## Remove containers and keep database and upload data
	@$(COMPOSE) down --remove-orphans

restart: ## Recreate API, web and gateway after .env edits (required for RESLOPE_S3_* changes)
	@$(COMPOSE) up -d --force-recreate api web gateway

logs: ## Tail 200 lines and follow API, web and gateway logs
	@$(COMPOSE) logs -f --tail=200 api web gateway

ps: ## List containers and their state
	@$(COMPOSE) ps

build: ## Build API and web images locally
	@$(COMPOSE) build api web

pull: ## Fetch API and web images using the configured tags or digests
	@$(COMPOSE) pull api web

upgrade: ## Fast-forward, rebuild and start on a build host. Exit nonzero on failure
	git pull --ff-only
	@$(MAKE) build
	@$(MAKE) up

backup: ## Save pg_dump and a local tarball in backups/<timestamp>/. Back up S3 separately
	@$(DEPLOY)/backup.sh

restore: ## Load a saved backup with make restore FROM=backups/<timestamp>
	@$(DEPLOY)/restore.sh "$$FROM"

psql: ## Connect to PostgreSQL interactively
	@. $(DEPLOY)/lib.sh; load_deploy_env; PG_TERMINAL=1 pg_tool psql

dev: ## Start a disposable stack with fixture accounts
	bun run dev

test: ## Run unit tests using SQLite without external services
	bun run test

test-pg: ## Test with a temporary PostgreSQL container and remove it on exit. SHARD=1/3 runs a third
	@set -e; name=reslope-testpg-$$$$; port=$$((20000 + RANDOM % 20000)); \
	  docker run -d --rm --tmpfs /var/lib/postgresql --name $$name -e POSTGRES_USER=t -e POSTGRES_PASSWORD=t -e POSTGRES_DB=t -p 127.0.0.1:$$port:5432 $$($(DEPLOY)/env-get.sh POSTGRES_IMAGE postgres:18-alpine) >/dev/null; \
	  trap "docker stop $$name >/dev/null" EXIT; \
	  for i in $$(seq 1 30); do docker exec $$name pg_isready -U t -d t >/dev/null 2>&1 && break; sleep 1; done; \
	  RESLOPE_DATABASE_URL=postgres://t:t@127.0.0.1:$$port/t?sslmode=disable bun --bun vitest run test/db-postgres.integration.test.ts test/artifact-data-store.integration.test.ts; \
	  RESLOPE_DB_DRIVER=postgres RESLOPE_DATABASE_URL=postgres://t:t@127.0.0.1:$$port/t?sslmode=disable bun run test:pg:rbac $(if $(SHARD),--shard=$(SHARD))
