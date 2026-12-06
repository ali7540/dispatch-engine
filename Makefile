# Dispatch Engine — every developer command lives here (AGENTS.md §3).
# Usage: make <target>. Run `make help` to list targets.
SHELL := /bin/bash
.DEFAULT_GOAL := help
export POSTGIS_IMAGE := $(shell ./infra/scripts/postgis-image.sh 2>/dev/null || echo postgis/postgis:17-3.5)
TEST_COMPOSE := docker compose -f docker-compose.test.yml
SERVER := npm run --workspace @de/server
ML_VENV := services/ml/.venv
PYTHON312 ?= python3.12
ML := cd services/ml && .venv/bin

.PHONY: help setup up down logs migrate seed dev dev-api dev-worker dev-web dev-ml lint typecheck test test-unit test-int \
        test-up test-down test-db-reset check test-e2e test-ml sim compare loadtest eval ml-export ml-train-eta \
        ml-train-demand ml-eval seed-eval sim-history eval-copilot

help: ## List targets
	@grep -E '^[a-zA-Z_-]+:.*?## ' $(MAKEFILE_LIST) | awk 'BEGIN{FS=":.*?## "}{printf "  \033[36m%-16s\033[0m %s\n", $$1, $$2}'

setup: ## Install deps, create .env from example
	@test -f .env || (cp .env.example .env && echo "Created .env from .env.example — edit secrets before production use")
	npm install
	@test -d $(ML_VENV) || $(PYTHON312) -m venv $(ML_VENV)
	$(ML_VENV)/bin/pip install -q -r services/ml/requirements-dev.txt
	@echo "PostGIS image for this machine: $(POSTGIS_IMAGE)"

up: ## Start dev postgres + redis
	docker compose up -d --wait

down: ## Stop dev containers (data kept in volumes)
	docker compose down

logs: ## Tail container logs
	docker compose logs -f

migrate: ## Apply DB migrations to the dev DB
	$(SERVER) migrate

seed: ## Seed the demo city into the dev DB (deterministic; RIDERS=10000 for load tests)
	$(SERVER) seed -- $(if $(RIDERS),--riders $(RIDERS),)

dev: ## Run api + worker + web with watch mode
	npx concurrently -n api,worker,web -c blue,magenta,green "$(MAKE) dev-api" "$(MAKE) dev-worker" "$(MAKE) dev-web"

dev-web: ## Run only the web app (http://localhost:5173)
	npm run dev -w @de/web

dev-api: ## Run only the API
	$(SERVER) dev:api

dev-worker: ## Run only the worker
	$(SERVER) dev:worker

lint: ## ESLint + Prettier + ruff
	npm run lint
	$(ML)/ruff check app tests training && .venv/bin/ruff format --check app tests training

typecheck: ## TypeScript checks for all workspaces + mypy --strict for the ML service
	npm run typecheck
	$(ML)/mypy app training

test-up: ## Start throwaway test postgres (5433) + redis (6380)
	$(TEST_COMPOSE) up -d --wait

test-down: ## Stop test containers (data is in-memory)
	$(TEST_COMPOSE) down

test-db-reset: test-down test-up ## Recreate the test DB from scratch

test-unit: ## Unit tests only (no containers needed)
	npm run test:unit

test-int: test-up ## Integration tests against the test containers
	npm run test:int

test: test-up ## Unit + integration tests
	npm run test

check: lint typecheck test test-ml ## Everything that must be green before a commit

# ---- Later phases (implemented in the task shown) ----
test-e2e: test-up ## Browser e2e on its own stack (test DB, API :3100, web :5174); first time: npx playwright install chromium
	npm run e2e -w @de/web
test-ml: ## ML service tests (pytest: contracts, baselines parity, features, leakage)
	$(ML)/python -m pytest -q

dev-ml: ## Run the ML service on :8001 (reads ML_SERVICE_TOKEN from .env)
	$(ML)/uvicorn app.server:app --port 8001 --env-file ../../.env
sim: ## live simulation against the running API (SCENARIO, RIDERS, MINUTES, PREP)
	npm run live -w @de/simulator -- --scenario $(or $(SCENARIO),normal) --riders $(or $(RIDERS),200) --minutes $(or $(MINUTES),25) --prep $(or $(PREP),5-10)
compare: ## offline NEAREST vs SMART reports into reports/ (SCENARIOS, SEEDS)
	npm run compare -w @de/simulator -- --scenarios $(or $(SCENARIOS),normal,dinner-spike,rider-shortage) --seeds $(or $(SEEDS),5)
sim-history: ## ML training data from the offline simulator: N full days, same fleet (DAYS=14)
	npm run history -w @de/simulator -- --days $(or $(DAYS),14)
loadtest: ## k6 against the dev stack (make dev-api + dev-worker running; make seed RIDERS=10000): SCRIPT=mixed|location_ingest|order_create DURATION=5m
	$(SERVER) loadtest -- --script $(or $(SCRIPT),mixed) --duration $(or $(DURATION),5m) --rate $(or $(RATE),2500) $(if $(SUMMARY),--summary $(SUMMARY),)
secret-scan: ## Scan the full git history + working tree for secrets (T36; gitleaks-equivalent rules, exit 1 on findings)
	$(SERVER) secret-scan
eval: eval-copilot ml-eval ## All evals (copilot needs LLM_API_KEY; ML needs trained models)
eval-copilot: ## Copilot eval on the eval world (👤 key in .env); EVAL_DRY_RUN=1 checks gold facts without a key
	$(SERVER) eval-copilot -- $(if $(EVAL_DRY_RUN),--dry-run,)
seed-eval: ## Build the copilot eval world in dispatch_eval (evals/copilot/eval-world.md)
	$(SERVER) seed-eval
ml-train-eta: ## Train the pickup-ETA model on services/ml/data (make sim-history first)
	$(ML)/python -m training.train_eta
ml-eval: ## Append the newest models' held-out results + verdict to evals/ml/results.md
	$(ML)/python -m training.evaluate --which eta
	$(ML)/python -m training.evaluate --which demand
ml-export: ## Export live demand + finished ETA legs from the DEV database (read-only) to services/ml/data/live_*.csv
	cd services/ml && .venv/bin/python -m training.export --env-file ../../.env
ml-train-demand: ## Train the zone demand model on services/ml/data/zone_demand.csv
	$(ML)/python -m training.train_demand
