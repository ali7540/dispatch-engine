# AGENTS.md — Dispatch Engine

> Instructions for any coding agent working in this repo. Claude Code loads this file through `CLAUDE.md`.
> Topic-specific rules live in `.claude/rules/`. Workflows live in `.claude/skills/` (`/start-task`, `/finish-task`, `/fix-bug`, `/prepare-checkpoint`).

## 1. What we are building
A real-time **food-delivery dispatch platform**. Customers order from restaurants, and the engine decides **which rider should take each order right now**. It looks at live GPS, food prep time, rider load, GPS freshness and predicted acceptance, not just "nearest rider".
It has four web apps (customer, restaurant, rider, ops), a simulator with 10k+ riders, a small Python ML service (ETA and demand forecast) and a read-only LLM ops copilot.
Goal: a resume project for SDE/AI roles. **Correctness, measurable results and explainable decisions matter more than feature count.**
Product spec: `docs/PRD.md`. Algorithm: `docs/DISPATCH_ENGINE.md`.

## 2. Fixed tech stack (do not change without an ADR + human approval)
| Area | Choice |
|---|---|
| Runtime | Node.js 26 LTS (`.nvmrc`), TypeScript strict, ESM, npm workspaces |
| Backend | Express 5, one codebase `apps/server`, two processes: **api** and **worker** |
| Validation / contracts | Zod schemas in `packages/shared` (used by server + web) |
| DB | PostgreSQL 17 + PostGIS 3.5, `pg` driver with plain parameterised SQL in repo files, SQL migrations (ADR-0012) |
| Live state | Redis 7+ (GEO, hashes, Lua scripts), Redis Streams for events, a small Redis delayed-job scheduler (ADR-0013) |
| Realtime | Socket.IO with Redis adapter |
| Auth | Email + password (argon2id), JWT access token (`jose`), rotating refresh token in httpOnly cookie |
| Frontend | React 19 + Vite 8 + TypeScript + Tailwind CSS v4 + TanStack Query + React Router; Leaflet + react-leaflet 5 + OpenStreetMap tiles |
| ML service | Python 3.12, FastAPI, scikit-learn / LightGBM, in `services/ml` |
| LLM | Any OpenAI-compatible API via the `openai` SDK; default Gemini (`LLM_BASE_URL`), model from `LLM_MODEL` |
| Tests | Vitest (unit + integration), Supertest, Playwright (e2e), pytest (ML), k6 (load) |
| Infra | Docker Compose for local dev; deployment target decided later (ADR-0010) |

Exact pinned versions are recorded in `PROGRESS.md → Environment facts`.

## 3. Commands (all via `make`; created in T01)
```
make setup       # install deps (npm + python venv), copy .env.example → .env if missing
make up / down   # start/stop postgres, redis (and ml) containers
make migrate     # run DB migrations on the dev DB      make seed   # seed demo city
make dev         # api + worker + web (+ ml) with watch mode
make lint        # eslint + prettier --check + ruff
make typecheck   # tsc --noEmit for all workspaces + mypy for ml
make test        # unit + integration (uses the *_test DB and Redis DB 15 only)
make test-unit | test-int | test-e2e | test-ml
make check       # lint + typecheck + test  ← must be green before every commit
make sim         # run the simulator         make compare   # NEAREST vs SMART report
make loadtest    # k6 scenarios              make eval      # copilot + ML evals
```

## 4. Read before every task (in this order)
1. `PROGRESS.md`: current state, open questions, known issues
2. `TASKS.md`: **only** your task's section, plus its `Depends on` tasks' status
3. The docs listed in the task's `Read` field, and nothing else unless needed
4. The relevant `.claude/rules/*.md` (path-scoped rules load automatically when you touch matching files)
5. `ERRORS.md`: skim lessons for the area you are touching

Then run `/start-task T<NN>`. Finish with `/finish-task T<NN>`.

## 5. Non-negotiable rules
1. **One task per session, one commit per task**, message `T<NN>: <summary>`. No batching tasks. Never amend or rewrite commits that already exist.
2. **Every acceptance criterion needs evidence** (test name and output, command output, or a screenshot path) before a task is ticked. If one can't be met: stop, write why in `PROGRESS.md`, and leave the task unticked.
3. **Tests never touch the dev/prod database or real paid/external APIs.** DB, Redis, queues, clock, random, ML client and LLM client are injected. Tests use `dispatch_test` DB + Redis DB 15 + mocks. The settings module refuses to start tests unless `DATABASE_URL` ends in `_test`. A test that asserts on a different resource than the code wrote to is a bug.
4. **Never skip, delete, `.only`, loosen or extend the timeout of a test, safety check, rate limit or validation** to make something pass. Fix the code or stop and ask.
5. **Every bug fixed goes into `ERRORS.md`** (use `/fix-bug`). An empty ERRORS.md after many tasks is a red flag.
6. **Docs change in the same commit as code**: `docs/API.md`, `docs/DB_SCHEMA.md`, `.env.example`, socket events, and any doc whose statement became false.
7. **No secrets in code, tests, fixtures, logs or git.** Config is read only through `apps/server/src/config/settings.ts` (Zod-validated). Nothing else reads `process.env`.
8. **New dependencies** must be justified in `PROGRESS.md → Dependencies added` (name, version, why, alternatives considered). Prefer the stack above and the standard library.
9. **Ambiguity → stop.** Write the question in `PROGRESS.md → Questions for human`, and do not guess on product, security or data decisions.
10. **Human-verification items** (marked 👤: gold eval answers, security config, accounts, keys, deployment) stay `UNVERIFIED` until the human confirms in writing.
11. Do not change `docs/PRD.md` requirements, ADR decisions or acceptance criteria yourself. Propose the change in `PROGRESS.md`.
12. Dispatch, money-like values (prices, rider pay) and state transitions follow `.claude/rules/dispatch-safety.md`. The LLM copilot follows `.claude/rules/ai-safety.md`.

## 6. Definition of done (per task)
- [ ] Every acceptance criterion in TASKS.md has evidence written in the task's `Evidence` block
- [ ] `make check` passes locally (paste the summary line)
- [ ] New logic has unit tests; new endpoints have integration tests (happy path + auth failure + validation failure + main domain error)
- [ ] Docs synced (API, schema, env, events, README if user-visible)
- [ ] `PROGRESS.md` updated (state, log entry, metrics if measured, deps, follow-ups)
- [ ] Bugs found during the task logged in `ERRORS.md`
- [ ] Task ticked in `TASKS.md`, one commit `T<NN>: ...`

## 7. Target folder layout
```
dispatch-engine/
├── AGENTS.md  CLAUDE.md  README.md  START_HERE.md  TASKS.md  PROGRESS.md  ERRORS.md  CONCEPTS.md
├── Makefile  package.json  .nvmrc  .env.example  docker-compose.yml  docker-compose.test.yml
├── apps/
│   ├── server/                  # Express api + worker (same code, 2 entrypoints)
│   │   ├── src/config/          # settings.ts (only env reader), logger
│   │   ├── src/db/              # pg pool + tx helper, migrate.ts, migrations/*.sql, seed/
│   │   ├── src/redis/           # client factory, lua/ scripts, keys.ts
│   │   ├── src/domain/          # PURE logic: state machines, dispatch scoring, geo math (no I/O)
│   │   ├── src/modules/<name>/  # routes.ts, service.ts, repo.ts, schemas.ts (auth, orders, riders, restaurants, dispatch, ops, copilot)
│   │   ├── src/events/          # outbox relay, stream consumers, event types
│   │   ├── src/jobs/            # delayed-job scheduler (ADR-0013) + staleness sweeper
│   │   ├── src/realtime/        # socket.io gateway, rooms, throttling
│   │   ├── src/clients/         # ml client, llm client (interfaces + real + fake)
│   │   ├── src/app.ts           # buildApp(deps) — DI root, no listen()
│   │   ├── src/entrypoints/     # api.ts, worker.ts
│   │   └── test/                # unit/, integration/, helpers/ (factories, test deps)
│   ├── web/                     # React app: /ops, /customer, /restaurant, /rider areas
│   │   └── src/{app,features/<area>,components,lib,styles}
│   └── simulator/               # synthetic city, rider movement, order generator, compare runner
├── packages/shared/             # zod schemas, enums, error codes, socket event contracts
├── services/ml/                 # FastAPI: /predict/eta, /predict/demand; training/, models/, tests/
├── infra/k6/                    # load test scripts
├── evals/                       # copilot/ and ml/ eval sets + results
├── docs/                        # PRD, ARCHITECTURE, API, DB_SCHEMA, DISPATCH_ENGINE, ML_PIPELINE,
│   └── adr/                     #   LLM_COPILOT, SIMULATOR, TESTING, EVAL + ADRs
└── reports/                     # REVIEW_<range>.md, load-test and compare reports
```

## 8. Architecture rules (summary; details in rules files)
- `src/domain/**` is **pure**: no DB, Redis, network, `Date.now()` or `Math.random()`. Pass the clock and RNG in. This is where most unit tests live.
- Routes are thin: validate (Zod) → call service → map result. Services hold business logic and transactions. Repos hold SQL.
- Every state change of an order, offer or rider goes through its state-machine function and writes an `order_events` outbox row **in the same DB transaction**.
- All cross-process communication uses the outbox → Redis Streams → consumers. Never call the worker from the api directly.
- Every external call (ML, LLM, OSM) has a timeout, a fallback and a metric.

## 9. Git
- Branch: work on `main` locally unless told otherwise. Commit only at `/finish-task`.
- Never commit `.env`, model binaries over 5 MB, `node_modules`, `.venv`, or large generated data (`data/`, `*.parquet`).
- Never force-push, rebase or amend published history.

## 10. When stuck
- Two failed attempts at the same fix → stop, write the hypothesis and evidence in `PROGRESS.md → Known issues`, and ask.
- Missing account/key (👤 task) → finish everything that doesn't need it, mock the rest, and note it in PROGRESS.
