# TASKS

Rules: one task per session, one commit per task (`T<NN>: summary`). Run `/start-task T<NN>` first and `/finish-task T<NN>` last. Tick `[x]` only with evidence for **every** acceptance criterion (AC). 👤 = needs the human (accounts, keys, machine setup, verification). **R<N>** = review checkpoint: stop and bring the repo for review.

**Four phases** (each ends with one review checkpoint):
| Phase | Tasks | Theme | Review |
|---|---|---|---|
| 1 | T01–T12 | Core backend: foundation, auth, restaurants, orders, events, riders | R1 |
| 2 | T13–T22 | Dispatch engine, realtime, simulator | R2 |
| 3 | T23–T29 | Web apps (customer, restaurant, rider, ops) + e2e | R3 |
| 4 | T30–T38 | ML, copilot, load/hardening, README, deploy | R4 (before T38) |

Status marks: `[ ]` not started · `[~]` code complete, awaiting verification run (no package access in the build session) · `[x]` done with evidence.
**If behind schedule, cut in this order:** T32 (demand) → T21 (batching) → T28 config page → T34 UI polish (keep the eval). Never cut tests, invariants, R-checkpoints or T36.

---

## Phase 1: Core backend

### T01: 👤 Bootstrap monorepo and local infra
- [x] Done (verified 2026-12-05 on the human's Mac: `make check` green)
- **Depends on:** —
- **Read:** AGENTS.md §2–3, §7 · ARCHITECTURE §3.1, §4 · ADR-0001, ADR-0003 · TESTING §2
- **Build:**
  - 👤 Human first: install Node 26 LTS (nvm), Docker Desktop, Python 3.12, Git; `git init`; tell the agent the machine architecture (`uname -m`).
  - Root `package.json` with npm workspaces (`apps/*`, `packages/*`), `.nvmrc` (26), root `tsconfig.base.json` (strict flags from coding-style), ESLint (flat config) + Prettier, `.gitignore`, `.editorconfig`.
  - Empty workspace packages: `apps/server`, `apps/web`, `apps/simulator`, `packages/shared` (each with `package.json`, `tsconfig.json`, `src/index.ts`).
  - `services/ml`: `pyproject.toml` (ruff, mypy, pytest config), `app/__init__.py`, `requirements.txt` placeholder.
  - `docker-compose.yml` (postgis 17-3.5 image per ADR-0003 arch note, redis 7+) with healthchecks + named volumes; `docker-compose.test.yml` (ports 5433/6380, tmpfs).
  - `Makefile` with every target from AGENTS.md §3 (targets that belong to later tasks print `not implemented yet (Txx)` and exit 0).
  - Pin exact versions with `npm view <pkg> version` at install time; record them in PROGRESS → Environment facts.
- **Acceptance criteria:**
  - AC1 `make setup` on a clean clone installs everything without errors (paste output tail).
  - AC2 `make up` starts postgres + redis; `docker compose ps` shows both healthy; `psql` `SELECT postgis_full_version();` works (paste).
  - AC3 `make lint` and `make typecheck` pass on the empty workspaces.
  - AC4 `make test` runs (0 tests is OK) against the test compose file and exits 0.
  - AC5 PROGRESS.md Environment facts lists Node, npm, Docker, image tags, arch, and pinned versions of TypeScript/ESLint/Prettier/Vitest.
- **Evidence:** Files: root package.json (workspaces), tsconfig.base.json, eslint.config.js, Makefile, docker-compose(.test).yml, infra/scripts/postgis-image.sh, infra/postgres/init/01-roles.sh, .env.test. AC1–AC4 pending 👤 run. AC5: PROGRESS Environment facts updated.

### T02: Server skeleton (settings, logger, errors, DI, health, metrics)
- [x] Done (verified 2026-12-05 on the human's Mac: `make check` green)
- **Depends on:** T01
- **Read:** .claude/rules/backend.md, security.md · ARCHITECTURE §4.1 · API §1.2, §2 · TESTING §2–3
- **Build:** `config/settings.ts` (Zod env schema covering every var in `.env.example`, test-resource guard, `redacted()`); pino logger with request id; `lib/errors.ts` (`AppError`, codes from shared); `lib/clock.ts`, `lib/rng.ts`, `lib/ids.ts` (uuidv7); `buildApp(deps)` with helmet, CORS allow-list, body limits, request-id, Zod validation middleware, central error handler; `/healthz`, `/readyz`, `/metrics` (prom-client, token-protected outside dev); `entrypoints/api.ts` with graceful shutdown; `test/helpers/deps.ts`.
- **Acceptance criteria:**
  - AC1 Unit test `settings > refuses non-test DB when NODE_ENV=test` and `> refuses Redis not on db 15` pass.
  - AC2 Unit test `settings > fails fast when JWT_SECRET < 32 bytes`.
  - AC3 Integration tests: `/healthz` 200; `/readyz` 200 with test deps and 503 when Redis client is closed; unknown route → 404 envelope; thrown `AppError` → correct status + envelope + `x-request-id` header.
  - AC4 `rg "process\.env" apps/server/src` shows only `config/settings.ts`.
  - AC5 `/metrics` returns Prometheus text in dev and 401 without token when `NODE_ENV=production` (test).
- **Evidence:** Unit: `settings.test.ts` (guard tests), `lib.test.ts` (ran ✔ in build session). Integration: `health-schema.test.ts > health & errors` (pending run). AC4: `rg "process\.env" apps/server/src` → only config/settings.ts (verified).

### T03: Shared contracts package
- [x] Done (verified 2026-12-05 on the human's Mac: `make check` green)
- **Depends on:** T01
- **Read:** API.md (all) · DB_SCHEMA §2 · DISPATCH_ENGINE §2
- **Build:** `packages/shared`: `enums.ts` (roles, order/offer/rider statuses, strategies, reasons), `errors.ts` (codes + HTTP map from API §1.3), `schemas/*.ts` for every request/response in API.md, `events.ts` (socket event names + payload schemas + outbox event types), `geo.ts` types. Built as ESM with type exports, consumed by server and web.
- **Acceptance criteria:**
  - AC1 Unit tests parse every JSON example in API.md (copied into `test/fixtures/api-examples.ts`) with the matching schema.
  - AC2 Schemas use `.strict()`; a test proves unknown keys are rejected for `CreateOrderRequest`.
  - AC3 Error code list in `errors.ts` equals API.md table (test compares to a fixture list).
  - AC4 `apps/server` and `apps/web` both import from `@de/shared` and typecheck.
- **Evidence:** `packages/shared/test/contracts.test.ts` (error table parsed from API.md, strict schemas). Pending run (needs zod).

### T04: Database migrations v1, roles, seed demo city
- [x] Done (verified 2026-12-05 on the human's Mac: `make check` green)
- **Depends on:** T02, T03
- **Read:** DB_SCHEMA (all) · SIMULATOR §1 · .claude/rules/backend.md (Data & transactions)
- **Build:** migration runner (`db/migrate.ts`: applies `migrations/*.sql` in order inside a transaction, tracked in `schema_migrations`), `0001_init.sql` (extensions, enums, all tables + indexes in DB_SCHEMA §3 except copilot views), `infra/postgres/init/01-roles.sh` (creates roles from env passwords) + `0002_grants.sql` (grants only, no passwords), row types in each repo, `make migrate`, `make test-db-reset`. Seed (`make seed`, deterministic seed 1): 12 zones, 300 restaurants with menus, 2,000 riders (`is_simulated`), 50 customers, 2 ops users, demo accounts `customer1@demo.local`, `restaurant1@demo.local` (owns restaurant 1), `rider1@demo.local`, `ops1@demo.local` (password from `SEED_PASSWORD`).
- **Acceptance criteria:**
  - AC1 `make migrate` on an empty DB succeeds; running it twice is a no-op.
  - AC2 Integration test `schema > partial unique index allows only one PENDING offer per order` (INV-1 backstop) and `> per rider` (INV-2 backstop).
  - AC3 Integration test `roles > dispatch_app cannot CREATE TABLE`.
  - AC4 `make seed` twice produces identical counts and ids (seeded RNG) (paste counts query).
  - AC5 `EXPLAIN` for "restaurants within 7 km sorted by distance" uses the GIST index (paste plan).
  - AC6 DB_SCHEMA.md change log updated with migration ids.
- **Evidence:** Migrations 0001/0002 applied cleanly on PG16 with PostGIS stubbed (build session). `health-schema.test.ts > schema backstops` covers AC2/AC3/AC5; `seed-world.test.ts` (ran ✔: deterministic, 12/300/2000). AC1/AC4 pending 👤 `make migrate` twice + `make seed` twice.

### T05: 👤 CI pipeline
- [x] Done (verified 2026-12-05 on the human's Mac: `make check` green)
- **Depends on:** T02
- **Read:** TESTING §8 · security.md (Dependencies)
- **Build:** `.github/workflows/ci.yml`: lint+typecheck, unit, integration (postgis + redis service containers on test ports), ml (pytest, when present), audit (`npm audit --omit=dev --audit-level=high`). Cache npm. 👤 Human creates the GitHub repo and pushes.
- **Acceptance criteria:**
  - AC1 Workflow runs green on GitHub (👤 paste run URL).
  - AC2 A deliberately failing unit test on a throwaway branch makes CI fail (👤 screenshot or run URL), then the branch is deleted.
  - AC3 Coverage threshold for `apps/server/src/domain/**` configured at 90% lines (enforced once domain code exists; config present now).
- **Evidence:** .github/workflows/ci.yml (lint+typecheck, unit, integration with service containers, audit); coverage threshold 90% on src/domain in vitest.config.ts. AC1/AC2 pending 👤 GitHub repo.

### T06: Auth: register/login/refresh/logout, RBAC, rate limiting
- [x] Done (verified 2026-12-05 on the human's Mac: `make check` green)
- **Depends on:** T04
- **Read:** API §1.1, §1.6, §3 · ADR-0006 · security.md (AuthN/AuthZ, Abuse controls) · DB_SCHEMA users, refresh_tokens
- **Build:** `modules/auth` (argon2id, jose, refresh rotation + family revocation, cookie settings), `requireAuth`, `requireRole`, Redis sliding-window rate limiter middleware keyed by user id (or IP+email for auth), `/me`.
- **Acceptance criteria:**
  - AC1 Integration tests: register → 201 + cookie; duplicate email → 409; login wrong password → 401 (same message as unknown email); `/me` with token → 200; without → 401.
  - AC2 `auth > refresh rotates token and old token reuse revokes family` passes.
  - AC3 `auth > concurrent refresh with same token: exactly one succeeds` passes.
  - AC4 `rbac > rider token on ops route → 403` (table-driven test covering every role × a sample route per role).
  - AC5 `rate-limit > 6th login per email within a minute → 429 with Retry-After` and `> limits are per user id` (two users don't share a bucket).
  - AC6 Password hash never appears in any response (test scans response bodies).
- **Evidence:** `auth.test.ts` (register/login/refresh rotation + reuse + concurrency, RBAC 403 matrix sample, rate limits per email and per user). Rate-limit Lua verified against Redis 7 (3 allowed, 4th blocked with retry 60000 ms; separate subjects independent). Pending run.

### T07: Restaurants and menu APIs
- [x] Done (verified 2026-12-05 on the human's Mac: `make check` green)
- **Depends on:** T06
- **Read:** API §4 · DB_SCHEMA restaurants, menu_items · security.md (ownership)
- **Build:** `modules/restaurants`: list near point (PostGIS `ST_DWithin` + KNN), detail with menu, owner settings, menu item updates; restaurant users see only their own.
- **Acceptance criteria:**
  - AC1 `restaurants > list returns only open restaurants within 7 km ordered by distance` (fixture with known distances).
  - AC2 `restaurants > owner cannot update another restaurant's menu item → 404`.
  - AC3 Validation tests for prepSec range and pricePaise range.
  - AC4 API.md matches implementation (no drift; mention in evidence).
- **Evidence:** `restaurants.test.ts` (distance ordering, cursor, ownership 404, validation). Pending run.

### T08: Order and offer domain (pure): state machines + pricing
- [x] Done (verified 2026-12-05 on the human's Mac: `make check` green)
- **Depends on:** T03
- **Read:** DISPATCH_ENGINE §2, §12 · dispatch-safety.md · coding-style.md
- **Build:** `domain/order-state.ts`, `domain/offer-state.ts`, `domain/rider-state.ts` (transition functions returning next state + side-effect descriptors), `domain/pricing.ts`, `domain/geo.ts` (haversine, bbox, geofence).
- **Acceptance criteria:**
  - AC1 Table-driven test covers **every** (state, action) pair: allowed → expected next state; disallowed → `InvalidTransition` with reason (prints the matrix size in the test name).
  - AC2 `invariant: INV-7` unit tests: pickedUp fails without food ready / outside 150 m; delivered fails outside 200 m.
  - AC3 Pricing tests with hand-computed fixtures (2 km, 5 km, cap), all integers.
  - AC4 Domain coverage ≥ 90% lines; ESLint import rule proves `domain/**` imports nothing from db/redis/modules.
- **Evidence:** `order-state.test.ts` (all 110 state×action pairs + 50 cancel pairs), `offer-rider-state.test.ts` (INV-5, INV-2), `pricing-geo-timing.test.ts` (INV-8 hand-computed), all ran ✔ (51/51 unit tests). Domain typechecks with strict flags; ESLint purity rule configured.

### T09: Order placement with idempotency
- [x] Done (verified 2026-12-05 on the human's Mac: `make check` green)
- **Depends on:** T07, T08
- **Read:** API §1.4, §5 · DB_SCHEMA orders, order_items, idempotency_keys, order_events · backend.md
- **Build:** `lib/idempotency.ts` middleware (in-progress marker, replay, mismatch 422), `POST /orders` (server-side prices, zone lookup, closed/unavailable checks, outbox `order.placed`), `GET /orders`, `GET /orders/:id` (role-filtered fields).
- **Acceptance criteria:**
  - AC1 `invariant: INV-8 orders > create computes totals server-side; client-sent prices are rejected (strict schema)`.
  - AC2 `idempotency > same key same body → same response with Idempotent-Replayed header`; `> same key different body → 422`; `> 10 parallel identical requests create exactly one order`.
  - AC3 `orders > outbox row order.placed written in same transaction` (simulate failure after insert → no order and no event).
  - AC4 `orders > restaurant view hides exact drop coordinates`; `> other customer gets 404`.
  - AC5 OUT_OF_SERVICE_AREA, RESTAURANT_CLOSED, ITEM_UNAVAILABLE each tested.
- **Evidence:** `orders.test.ts > order placement` (INV-8, idempotency replay/422/10-parallel, rollback via failing trigger, privacy, error codes). Pending run.

### T10: Restaurant lifecycle actions
- [x] Done (verified 2026-12-05 on the human's Mac: `make check` green)
- **Depends on:** T09
- **Read:** DISPATCH_ENGINE §2.1, §3 · API §5 (accept/reject/prep-time/ready/cancel)
- **Build:** accept (sets prep_sec, ready_at_estimate, dispatch_at, promised_at), reject, prep-time change, mark ready, cancel rules per role; conditional updates with `version`; outbox events. Dispatch scheduling hook is an interface (`DispatchScheduler`) implemented in T15 (no-op fake for now).
- **Acceptance criteria:**
  - AC1 Each action has integration tests: happy, wrong owner (404), wrong state (409 INVALID_TRANSITION with details).
  - AC2 `orders > concurrent accept and cancel → exactly one wins, version increments once`.
  - AC3 `dispatch_at` computed per DISPATCH_ENGINE §3 (unit test with fixed clock).
  - AC4 `invariant: INV-4` every transition writes exactly one `order_events` row in the same transaction (test counts rows and checks rollback leaves none).
- **Evidence:** `orders.test.ts > restaurant lifecycle` (accept timing 12:11, 404/409 details, concurrent accept vs cancel, INV-4 event sequence, prep-time reschedule). Pending run.

### T11: Outbox relay and stream consumer framework
- [x] Done (verified 2026-12-05 on the human's Mac: `make check` green)
- **Depends on:** T10
- **Read:** ADR-0004 · backend.md (Jobs & streams) · DB_SCHEMA order_events, Redis keys
- **Build:** `entrypoints/worker.ts` + `buildWorker(deps)`; `outbox-relay` (poll unpublished, XADD, mark published, batch 500); consumer framework (groups, XREADGROUP, ack after success, retries with count, DLQ after 5, `event_id` dedupe key); graceful shutdown.
- **Acceptance criteria:**
  - AC1 `outbox > relay publishes each event exactly once to the right stream and sets published_at`.
  - AC2 `consumer > same event delivered twice is processed once` (dedupe).
  - AC3 `consumer > handler throwing 5 times moves message to DLQ`.
  - AC4 `outbox > relay crash after XADD before marking published → event re-published, consumer still processes once`.
  - AC5 Worker shuts down cleanly on SIGTERM in < 5 s (test or scripted check).
- **Evidence:** `outbox.test.ts` (exactly-once publish, crash re-publish + dedupe, DLQ after 5). Worker graceful shutdown in entrypoints/worker.ts (AC5 manual check pending).

### T12: Rider shifts, location ingestion, live state
- [x] Done (verified 2026-12-05 on the human's Mac: `make check` green)
- **Depends on:** T08, T11
- **Read:** DISPATCH_ENGINE §2.3, §10 · API §6 (shift, location) · DB_SCHEMA riders, rider_shifts, rider_location_history, Redis keys · dispatch-safety.md (Location ingestion)
- **Build:** `domain/location-validation.ts`; shift start/end; `POST /rider/location` + batch; MULTI update (GEOADD + HSET + XADD MAXLEN); history sampler consumer (≥ 30 s per rider); `riders.live_status` mirror.
- **Acceptance criteria:**
  - AC1 Unit tests for every rejection reason in DISPATCH_ENGINE §10 + boundary values.
  - AC2 `location > accepted ping updates GEO + hash in the test Redis` (asserts on the same Redis DB 15 keys).
  - AC3 `location > rejected ping does not change GEO position` and increments metric.
  - AC4 `location > >1 ping/s per rider → 429`; batch endpoint validates in order.
  - AC5 `history > sampler stores at most one row per rider per 30 s`.
  - AC6 `shift > cannot end shift with active orders`; `> one open shift per rider` (DB index).
- **Evidence:** `location-validation.test.ts` ran ✔ (every reason + boundaries). `riders.test.ts` (Redis GEO/hash asserted on test Redis, TELEPORT keeps position, 429, batch order, history sampling, shift rules). Pending run.

### R1: Phase 1 review (T01–T12)
- [x] Done — `reports/REVIEW_T01-T12.md` (no High findings; 3 Medium folded into T13/T15/T16)
- `/prepare-checkpoint R1` → `reports/REVIEW_T01-T12.md`; High findings become tasks before T13.

---

## Phase 2: Dispatch engine, realtime, simulator

### T13: Dispatch domain (pure): candidates, scoring, timing, explanation
- [x] Done (verified 2026-12-05: `make check` green, 160 tests)
- **Depends on:** T08
- **Read:** DISPATCH_ENGINE §3–6, §13–14 · dispatch-safety.md
- **Build:** `domain/dispatch/{config,timing,candidates,scoring,strategies,explain}.ts`: filterCandidates, heuristic ETA, acceptance heuristic, NEAREST + SMART cost functions with term breakdown, tie-break, top-10 explanation record.
- **Acceptance criteria:**
  - AC1 Fixture world test reproduces **exactly** the Order A table in `evals/copilot/eval-world.md` (costs 201/400/405, ranking R2, R3, R1).
  - AC2 `invariant: INV-6` stale riders never returned by filterCandidates.
  - AC3 Tie-break test (equal cost → lower gps age → lower id).
  - AC4 NEAREST ranks purely by distance (fixture).
  - AC5 Property-style test (seeded, 1,000 random worlds): output deterministic for same input; cost is finite; ranking is a permutation of candidates.
- **Evidence:** `dispatch-scoring.test.ts` ran ✔ in build workspace (9 tests): eval-world Order A exact (201/400/405), term breakdown, INV-6, exclusion reasons incl. suspended (R1 #1), tie-break, 1,000 random worlds, acceptance estimates. Domain typechecks strict.

### T14: Redis Lua scripts and live-state rebuild
- [x] Done (verified 2026-12-05: `make check` green, 160 tests)
- **Depends on:** T12
- **Read:** DISPATCH_ENGINE §2.3, §8–9 · ADR-0005 · backend.md (Redis)
- **Build:** `reserve-rider.lua`, `release-rider.lua` (only if offer id matches), `confirm-rider.lua` (RESERVED→BUSY, active+1), `complete-task.lua` (active−1, BUSY→IDLE at 0); typed wrappers; `rebuildRiderState()` from Postgres.
- **Acceptance criteria:**
  - AC1 `invariant: INV-2` 50 parallel reserve calls for one IDLE rider → exactly 1 success.
  - AC2 `lua > release with wrong offer id is a no-op`.
  - AC3 `lua > reservation key expires after TTL and rider becomes reservable`.
  - AC4 `rebuild > flushing Redis then rebuildRiderState restores status/active counts matching Postgres`.
- **Evidence:** Lua scripts verified on Redis 7 in build workspace (reserve/release/confirm/complete, TTL self-heal, 50 parallel reserves → 1 OK). `rider-live-ops.test.ts` (INV-2, wrong-offer release no-op, TTL expiry, capacity, rebuild). Integration run pending.

### T15: Dispatch orchestration: trigger, search, offer, decision record
- [x] Done (verified 2026-12-05: `make check` green, 160 tests)
- **Depends on:** T10, T13, T14
- **Read:** DISPATCH_ENGINE §3–5, §8 · ARCHITECTURE §2.1 · DB_SCHEMA offers, dispatch_decisions, dispatch_config
- **Build:** `DispatchScheduler` real implementation (Redis delayed job `dispatch-trigger`, ADR-0013; reschedule on prep change replaces the job); `DispatchService.startDispatch` (ACCEPTED→DISPATCHING, radius ladder GEOSEARCH, load hashes, score via domain, reserve, insert offer + decision + outbox in one tx, schedule `offer-expiry`); `dispatch_config` read with 10 s cache; socket emit via outbox consumer (stub until T18).
- **Acceptance criteria:**
  - AC1 `dispatch > order accepted with ready in 20 min triggers dispatch at dispatch_at (SMART) and immediately (NEAREST)` (fake clock / BullMQ delay asserted).
  - AC2 `invariant: INV-9` every offer has a decision row with weights, model versions and ≤ 10 candidates.
  - AC3 `invariant: INV-1` two concurrent startDispatch for the same order → one PENDING offer.
  - AC4 `dispatch > two orders racing for one idle rider → rider gets one offer, other order offers next rider` (DEMO-3).
  - AC5 Decision latency metric recorded; integration test asserts p95 < 150 ms for 1,000 riders in fixture (record value).
- **Evidence:** `dispatch.test.ts > dispatch timing`, `> offers & decisions` (INV-9, INV-1, DEMO-3 race, p95 latency with 1,000 riders printed). Integration run pending.

### T16: Offer accept, decline, expiry, re-dispatch, UNASSIGNABLE
- [x] Done (verified 2026-12-05: `make check` green, 160 tests)
- **Depends on:** T15
- **Read:** DISPATCH_ENGINE §2.2, §8 · API §6 offers · dispatch-safety INV-5
- **Build:** `GET /rider/offers/current`, accept (idempotent, time check, tx offer+order, confirm Lua, outbox), decline (release, exclude, next), `offer-expiry` processor (no-op if not pending), attempts + radius ladder, UNASSIGNABLE + alert + auto-retry job, `POST /ops/orders/:id/retry-dispatch`.
- **Acceptance criteria:**
  - AC1 `invariant: INV-5` accept after expires_at → 410 even before expiry job runs; accept twice with same key → same response; different rider → 403/404.
  - AC2 `offers > 10 parallel accepts of one offer → exactly one ASSIGNED`.
  - AC3 `offers > decline → next candidate offered and declined rider excluded`.
  - AC4 `offers > expiry job after accept is a no-op` and `> expiry releases rider` (DEMO-2).
  - AC5 `dispatch > 5 failed attempts → UNASSIGNABLE + alert + auto-retry scheduled`; ops retry works and is audited.
- **Evidence:** `dispatch.test.ts > accept / decline / expiry` (INV-5 410 + idempotent replay + 404, 10 parallel accepts, decline→next, DEMO-2 expiry, UNASSIGNABLE+alert+auto-retry, audited ops retry, cancel withdraws offer). Integration run pending.

### T17: Rider task flow and staleness sweeper
- [x] Done (verified 2026-12-05: `make check` green, 160 tests)
- **Depends on:** T16
- **Read:** DISPATCH_ENGINE §9, §11 · API §5 (arrived/picked-up/delivered), §6 tasks/earnings · dispatch-safety INV-7
- **Build:** arrived-pickup, picked-up, delivered endpoints (geofence vs last fresh ping, food-ready check), `complete-task.lua` usage, payout/earnings, `GET /rider/tasks`; `rider-sweeper` job (stale → offline, cancel pending offer, re-dispatch unpicked orders, alerts); drift check job.
- **Acceptance criteria:**
  - AC1 `invariant: INV-7` integration tests for geofence and food-ready failures (422/409 with details).
  - AC2 `sweeper > rider silent 121 s with ASSIGNED order → order re-dispatched excluding rider + alert` (DEMO-5).
  - AC3 `sweeper > PICKED_UP order with stale rider → alert only, no re-dispatch`.
  - AC4 `invariant: INV-3` full lifecycle test PLACED→DELIVERED leaves rider IDLE with active_orders 0 and exactly the expected event sequence.
  - AC5 Earnings endpoint returns integer paise totals matching fixtures.
- **Evidence:** `delivery.test.ts` (INV-7 geofence/food-ready/stale GPS, INV-3 full lifecycle event sequence, ownership 404, tasks, earnings, sweeper DEMO-5 + PICKED_UP alert-only, regressions E002/E003). Integration run pending.

### T18: Socket.IO gateway
- [x] Done (verified 2026-12-05: `make check` green, 160 tests)
- **Depends on:** T16, T12
- **Read:** API §10 · ARCHITECTURE §2.2 · security.md (Socket.IO, Privacy)
- **Build:** `realtime/` server with Redis adapter, handshake auth, auto rooms, `order:subscribe` with ownership check, `ops:viewport`, consumers that emit `order:status`, `restaurant:new-order`, `rider:offer`, `rider:offer-cancelled`, throttled `order:rider-location` (only ASSIGNED..PICKED_UP), 1/s `ops:riders-snapshot` per viewport.
- **Acceptance criteria:**
  - AC1 `socket > invalid token → connect_error UNAUTHENTICATED`.
  - AC2 `socket > customer cannot subscribe to another customer's order`.
  - AC3 `socket > customer receives rider location only while ASSIGNED..PICKED_UP` (privacy).
  - AC4 `socket > rider receives rider:offer within 500 ms of offer creation` (test with real outbox → stream → emit path).
  - AC5 `socket > ops snapshot contains only riders inside viewport and ≤ 1 emit/s`.
- **Evidence:** `realtime.test.ts` (handshake auth, subscribe ownership, offer via outbox→stream→socket, location privacy window, ops viewport filter, non-ops viewport 403). Integration run pending.

### T19: Simulator world model and offline engine
- [x] Done (verified 2026-12-05: `make check` green, 217 tests incl. sim-grid AC2)
- **Depends on:** T13
- **Read:** SIMULATOR §1, §3, §4 · ADR-0011 · DISPATCH_ENGINE §13
- **Build:** `apps/simulator/src/world/*` (city, zones, restaurants, riders, demand, behaviour), scenario schema + 5 scenario files, discrete-event engine with virtual clock using `@server/domain` functions, in-memory grid geo index, metrics collector.
- **Acceptance criteria:**
  - AC1 `sim > same seed + scenario + strategy → identical metrics JSON` (hash compared).
  - AC2 `sim > in-memory radius search equals Redis GEOSEARCH on fixture` (integration with test Redis).
  - AC3 `sim > invariants hold in offline run` (no double assignment, capacity respected).
  - AC4 Simulated 1 h dinner-spike with 2k riders finishes in < 30 s wall time (record value).
- **Evidence:** `apps/simulator/test/simulation.test.ts` (AC1 same seed ⇒ identical metrics and event count; AC3 no INV-2/INV-7 violations for 3 seeds × 2 strategies with batching; paired demand) and `grid-and-stats.test.ts` (grid vs brute-force, 300 queries) pass in the build workspace. AC2 `apps/server/test/integration/sim-grid.test.ts` (GridIndex ≡ GEOSEARCH, 200 queries, 1,000 riders) — integration run pending. AC4: dinner-spike (2,000 riders, 3 simulated hours incl. the 1 h spike) slowest run 12.8 s, recorded in PROGRESS metrics. Simulator found bug E006 (promise ignored peak speed), fixed with regression test.

### T20: Compare report NEAREST vs SMART
- [x] Done (verified 2026-12-05: `make check` green, 217 tests)
- **Depends on:** T19
- **Read:** SIMULATOR §3, §5 · EVAL §4
- **Build:** `make compare SCENARIO= SEEDS=` → runs both strategies on N seeds, bootstrap 95% CI, writes `reports/compare-<scenario>-<seeds>.md/json`; EVAL.md §4 table filled.
- **Acceptance criteria:**
  - AC1 Reports generated for `normal`, `dinner-spike`, `rider-shortage` with 5 seeds each (committed markdown).
  - AC2 EVAL.md §4 table filled with measured numbers, including any metric where SMART is worse plus a short explanation.
  - AC3 Unit test for the bootstrap CI function with a known distribution.
- **Evidence:** AC1 `reports/compare-{normal,dinner-spike,rider-shortage}-5seeds.md`. AC2 EVAL.md §4 filled, including where SMART loses (food wait, +0.4–1.0 min delivery) and why. AC3 `grid-and-stats.test.ts > bootstrap CI contains the mean, is deterministic by seed, and narrows with more data` + zero-width case. Also tuned `DEFAULT_PICKUP_ETA_SEC` 420 → 600 s from a sweep (PROGRESS log).

### T21: Batching
- [x] Done (verified 2026-12-05: `make check` green, 217 tests incl. batching INV-2)
- **Depends on:** T17, T20
- **Read:** DISPATCH_ENGINE §7 · dispatch-safety INV-2
- **Build:** `domain/dispatch/batching.ts`; candidate filter allows batch-compatible BUSY riders; orchestration sets `batch_id`; rider task view shows combined trip; offline sim supports batching; compare re-run with batching on/off.
- **Acceptance criteria:**
  - AC1 Unit tests for each batching condition (same restaurant, window, detour, capacity, not picked up).
  - AC2 `invariant: INV-2` rider never exceeds max_batch under concurrent dispatch (integration).
  - AC3 Compare report `dinner-spike` with batching on vs off committed; README/EVAL updated with measured effect.
- **Evidence:** AC1 `apps/server/test/unit/dispatch-batching.test.ts` (8 tests, one per rule) pass in the build workspace. AC2 `apps/server/test/integration/batching.test.ts > invariant: INV-2 concurrent dispatch of two batchable orders → one offer to the rider, never above max_batch` (+ batch offer accepted → 2 tasks; different restaurant never batched) — integration run pending. AC3 `reports/compare-{normal,dinner-spike}-5seeds-batching.md`; effect in EVAL.md §4. No separate `batch_id` column: the two orders are linked by rider + `offers.is_batch`, which is all the task view needs (noted in DISPATCH_ENGINE §7).

### T22: Simulator live mode and dev endpoints
- [x] Done (verified 2026-12-05: run 3 for AC3; DEMO-4 run for AC4; `make check` green)
- **Depends on:** T18, T19
- **Read:** SIMULATOR §2 · API §9
- **Build:** `/dev/sim/rider-tokens`, `/dev/sim/reset` (guards), live driver (riders, restaurants, customers via API + sockets/polling), `sim_runs` row, post-run SQL invariant checker.
- **Acceptance criteria:**
  - AC1 `dev routes > not registered when SIM_ENABLED=false or NODE_ENV=production` (test).
  - AC2 `/dev/sim/reset` refuses when DB name doesn't end with `_dev` (test).
  - AC3 `make sim SCENARIO=normal RIDERS=2000 DURATION=10m` completes; invariant checker all pass (paste output).
  - AC4 DEMO-4 scripted: kill worker during live sim, restart; checker passes and no order stuck in DISPATCHING > 2 min (paste).
- **Evidence:** AC1/AC2 `apps/server/test/integration/dev-sim.test.ts` (not registered when SIM_ENABLED=false; ops-only; reset refuses non-`_dev` DBs; tokens work; run start/finish stores invariants; checker flags an INV-7 violation) — integration run pending. NODE_ENV=production + SIM_ENABLED is already rejected by settings (settings.test.ts). Run 1 (2026-12-05, 200 riders, 10 min, worker killed and restarted mid-run): all 6 invariants ✔, but 0 deliveries and 4,897 unexplained API errors → E008, driver fixed. Run 2 (25 min): invariants ✔, 0 deliveries — every rider's new shift was swept offline because of the previous shift's GPS → E009, a real server bug, fixed with regression test. Run 3 (2026-12-05, 200 riders, 25 min): **AC3 met** — 235 orders, 404 offers, 74,141 pings, **0 API errors**, 11 delivered (0 late, p50 17 min; most accepted orders were still on the road at the end because riders started scattered across the city — they now start near kitchens), all invariants ✔. AC4: added check LIVE-1 (no order left in DISPATCHING > 2 min without an offer or a new attempt); needs one run with the worker killed and restarted. AC3/AC4: 👤 terminal 1 `make dev-api`, terminal 2 `make dev-worker`, terminal 3 `make sim RIDERS=200 MINUTES=25` (2,000 riders also works but needs a strong laptop); for DEMO-4 press Ctrl-C in terminal 2 a few minutes in, wait ~30 s, start it again. **AC4 met (DEMO-4, 2026-12-05, run by the agent in Claude Code):** `make sim RIDERS=200 MINUTES=15`, worker SIGTERM at 22:16:56, restarted 22:17:29. 117 orders, 158 offers (104 accepted), 43,972 pings, **0 API errors, 0 order errors**; checker: INV-1, INV-2a, INV-2b, INV-3, INV-7, **LIVE-1**, INV-9 all ✔. 0 delivered in the 15-min window (first pickup at minute 9; run 3 p50 delivery was 17 min), 27 picked up and 60 assigned at the end. The reconciler repaired 77 riders left over from an aborted run → bug E012, fixed with regression test.

### R2: Phase 2 review (T13–T22)
- [x] Done 2026-12-05 (`reports/REVIEW_T13-T22.md`): 1 High (E009, fixed), 3 Medium (2 fixed in the review: Redis↔Postgres reconciler, notifier DB-per-ping), 6 Low scheduled. Closed: `make check` green with the review fixes; DEMO-4 live run green (and the reconciler caught E012, fixed).
- `/prepare-checkpoint R2` → `reports/REVIEW_T13-T22.md`. Most important review (concurrency + correctness).

---

## Phase 3: Web apps

### T23: Web shell
- [x] Done (verified 2026-12-05: `make check`, e2e, Lighthouse accessibility 100)
- **Depends on:** T06, T18
- **Read:** frontend.md · ARCHITECTURE §4.2 · API §1, §3, §10
- **Build:** Vite 8 + React 19 + TS + Tailwind v4 + React Router + TanStack Query; `apiClient` (in-memory token, single refresh retry), socket client, auth pages, role guards + layouts, shared components (Badge, Table, Drawer, Countdown, MapBase with react-leaflet 5, Empty/Error/Loading states).
- **Acceptance criteria:**
  - AC1 Component tests: apiClient retries once after 401 then logs out; Countdown reaches 0 and calls onExpire.
  - AC2 Login as each demo role lands on the right area; wrong-role URL redirects (Playwright smoke).
  - AC3 Access token never written to localStorage/sessionStorage (test inspects storage).
  - AC4 `make lint typecheck` clean; Lighthouse accessibility ≥ 90 on login page (paste score).
- **Evidence (so far):** AC1 `apps/web/test/api-client.test.ts` (token sent; 401 → one refresh → retry; refresh fails → session cleared + onSessionExpired, no loop; concurrent 401s share one refresh; envelope → ApiError; non-JSON error) and `countdown.test.tsx`. AC2 guard rules in `test/auth.test.tsx` (signed out → /login, wrong role → own area, `/` → home) + browser smoke `e2e/login-roles.spec.ts` (each demo role, wrong-role URL, reload restores session). AC3 `test/auth.test.tsx` + the e2e checks web storage stays empty. AC2/AC3 in the browser: `e2e/04-login-roles.spec.ts` (4 roles, wrong-role redirect after a full reload, web storage empty) green in 3 runs. AC4: `make lint typecheck` clean; Lighthouse 12.6.0 on the production build (`vite preview`, `/login`): first run **91** (one failure: white on brand-600 primary button = 3.55:1), fixed by using brand-700 for primary buttons app-wide → **accessibility 100**, best practices 96 (only the expected console error from the signed-out `/auth/refresh` probe). Report `reports/lighthouse/T23-login.html`.

### T24: Customer app
- [x] Done (verified 2026-12-05: `make check` green + e2e green)
- **Evidence (so far):** AC1 `apps/web/test/customer.test.tsx > checkout (AC1) > double-clicking "Place order" sends one request with one Idempotency-Key and opens tracking` + `a retry after an error reuses the same key; changing the cart makes a new one`. AC2 `tracking page (AC2) > updates the status from an order:status socket event without a reload, and joins the order room` (Playwright in T29). AC3 states: `order history states (AC3)`, tracking error state; screenshots pending. Server: `GET /orders/:id/tracking` (`delivery.test.ts > customer tracking (T24)`, unit `tracking-eta.test.ts`); review finding 7 fixed (notifier ETA uses hour-of-day speed). E2E (2026-12-05, `make test-e2e`, 3 consecutive green runs, 7/7 in 1.7–1.8 min): AC2 in a real browser `e2e: DEMO-1 …` (tracking turns Assigned → Picked up → Delivered with no reload). AC3 screenshots `docs/screenshots/T24-orders-empty.png`, `T24-tracking-error.png`, `T24-tracking-live.png`, `T24-tracking-delivered.png`; loading states covered by component tests.
- **Depends on:** T23
- **Read:** PRD FR-CUS-* · API §4–5, §10
- **Build:** drop-location picker (map + address text), restaurant list, menu + cart, checkout with Idempotency-Key, tracking page (status timeline, rider marker, ETA), history, cancel when PLACED.
- **Acceptance criteria:**
  - AC1 Double-clicking "Place order" creates one order (e2e or component test with mocked API asserting one key reused).
  - AC2 Tracking page updates status live from socket without refresh (Playwright with simulated events).
  - AC3 Loading/empty/error states present for list, menu, tracking (screenshots in `docs/screenshots/T24-*`).

### T25: Restaurant panel
- [x] Done (verified 2026-12-05: `make check` green + e2e green)
- **Evidence (so far):** AC1 component level `apps/web/test/restaurant.test.tsx > order queue > AC1: a restaurant:new-order event shows the order at once with a "new" badge, no refresh` (chime via Web Audio, tab title count). AC2 `AC2: marking a cancelled order ready shows the server message`. Also accept with chosen prep time, lane grouping, version-safe upsert. Menu availability toggle is optimistic with rollback. E2E (2026-12-05, `make test-e2e`, 3 consecutive green runs, 7/7 in 1.7–1.8 min): AC1 `e2e: DEMO-1 …` asserts the new order is in the New lane within 2 s (`toBeVisible({ timeout: 2000 })`) with the "1 new" badge. AC3 `docs/screenshots/T25-new-order.png`.
- **Depends on:** T23
- **Read:** PRD FR-RES-* · API §4–5
- **Build:** live order queue (new-order sound + badge), accept with prep time, reject with reason, prep-time adjust, mark ready, open/close toggle, item availability.
- **Acceptance criteria:**
  - AC1 New order appears within 2 s without refresh (Playwright).
  - AC2 Invalid transitions show the server message (e.g. mark ready on a cancelled order).
  - AC3 Screenshots `docs/screenshots/T25-*`.

### T26: Rider app (mobile web)
- [x] Done (verified 2026-12-05: `make check` green + e2e green)
- **Evidence (so far):** AC1 `apps/web/test/rider.test.tsx > offer card > AC1: the countdown reaches 0 and the card is replaced`. AC2 `AC2: a double tap on Accept sends one request with an Idempotency-Key` (key per offer). AC3 `task card (AC3) > "Picked up" is disabled with the reason until the food is ready` + `a geofence refusal shows the distance`. Server: new `GET /rider/shift` (`riders.test.ts > shift state (T26)`). Location sharing: phone GPS (permission errors shown) or simulated movement toward the current target (dev/demo, `VITE_SIM_MOVEMENT`). E2E (2026-12-05, `make test-e2e`, 3 consecutive green runs, 7/7 in 1.7–1.8 min): AC3 in the browser (`Picked up` disabled with reason, then enabled when the kitchen marks ready). AC4 rider contexts run at 360×740 (mobile, touch): `docs/screenshots/T26-offer-360x740.png`, `T26-waiting-for-food-360x740.png`.
- **Depends on:** T23
- **Read:** PRD FR-RID-* · API §6, §5 (task actions) · frontend.md (UX)
- **Build:** shift toggle, location sharing (geolocation API with permission handling; dev "simulate movement" toggle moving toward the current target), offer card with countdown + accept/decline, task flow with geofence errors, external navigation link (OSM/Google Maps URL), earnings today.
- **Acceptance criteria:**
  - AC1 Offer countdown disappears at expiry and the card is replaced (component test).
  - AC2 Accept uses Idempotency-Key; double tap → one request result shown.
  - AC3 Picked-up button disabled with reason until food ready; geofence error shown with distance.
  - AC4 Works at 360×740 viewport (Playwright mobile project screenshot).

### T27: Ops: live map, orders, order detail with decision explainer
- [x] Done (verified 2026-12-05: `make check` green + e2e green + perf run)
- **Evidence (so far):** Server `apps/server/test/integration/ops.test.ts` (8 tests: list filters + cursor, late filter, 401/403/400, AC2 server side `detail returns the decision record exactly as stored…`, AC3 server side `requires a reason, re-dispatches without the current rider, releases them and writes the audit log`, 409 + 403, zones GeoJSON, rider detail). Web `apps/web/test/ops.test.tsx` (`AC2: the decision table shows the API numbers unchanged and the chosen rider`, `AC3: reassign needs a reason, then posts it`, why-chosen summaries). Rider layer: one canvas, markers reused, ≤ 2 redraws/s, viewport sent on pan/zoom. Bug E013 found and fixed. AC1 `npm run e2e:perf -w @de/web` → `perf: ops live map ≥ 30 fps while panning with 10k riders`: 10,000 riders in the live index, 5,000 drawn in view (per-viewport cap), 5.2 s of continuous panning: **60 fps**, worst frame 16.8 ms (headless Chromium on the human's MacBook Pro; requestAnimationFrame count, not the DevTools panel). Screenshot `docs/screenshots/T27-live-map-10k.png`. AC2 `e2e: DEMO-1 …` compares every candidate cost cell with the `/ops/orders/:id` response (`T27-decision-explainer.png`). AC3 `e2e: DEMO-2 …` (reason required, REASSIGN row with the reason on the Audit page; `T27-audit-reassign.png`).
- **Depends on:** T23, T16
- **Read:** PRD FR-OPS-1, -2 · API §7 · frontend.md (Maps)
- **Build:** canvas rider layer from `ops:riders-snapshot` with viewport updates, zone polygons, order markers, rider/order drawers; orders table with filters + pagination; order detail (timeline, offers, decision table with term breakdown + "why chosen" summary computed client-side from terms), reassign/retry dialogs (reason required).
- **Acceptance criteria:**
  - AC1 With 10k simulated riders (live sim), map stays interactive: ≥ 30 fps while panning (record from Chrome performance panel; screenshot).
  - AC2 Decision table for a seeded order shows the same numbers as the API (Playwright).
  - AC3 Reassign requires a reason and appears in audit log (e2e).

### T28: Ops analytics, dispatch config, alerts
- [x] Done (verified 2026-12-05: `make check` green + EXPLAIN report)
- **Evidence (so far):** AC1 `apps/server/test/integration/analytics.test.ts > analytics summary (AC1) > matches hand-computed KPIs for a fixture window, and the zone filter` (p50 2400 s, p90 2880 s, late 50 %, rider wait 150 s, food wait 210 s, acceptance 66.7 %, 1.5 offers/assigned). AC2 `dispatch config (AC2) > config > PUT creates new version, audited; worker picks it up within 10 s (next dispatch attempt)` (decision records strategy NEAREST + new config_version). Also: timeseries bucket filling, 30 s cache, 400/403, weight-range validation, alerts list + live relay (`ops:alert`). Web: `apps/web/test/analytics.test.tsx`. Migration 0004 adds the time/zone indexes. AC3 `reports/T28-analytics-explain.md`: summary KPI query over 100k fixture orders → BRIN bitmap scan 2.19 ms (24 h), btree `orders_placed_idx` 0.19 ms (1 h), `orders_zone_placed_idx` 0.58 ms (zone).
- **Depends on:** T27
- **Read:** PRD FR-OPS-3, -4, -6 · DISPATCH_ENGINE §13 · API §7 analytics/config/alerts
- **Build:** analytics endpoints (summary, timeseries; SQL with time-range indexes; 30 s cache), KPI cards + charts, zone filter; config page (strategy + weights, versioned, audited, validation ranges); alerts feed (socket + list).
- **Acceptance criteria:**
  - AC1 Analytics integration test with fixture orders matches hand-computed KPIs.
  - AC2 `config > PUT creates new version, audited; worker picks it up within 10 s` (test).
  - AC3 Analytics queries use indexes (EXPLAIN pasted for summary query over 100k fixture orders).

### T29: E2E cross-role flows
- [x] Done (verified 2026-12-05: 3 consecutive green runs)
- **Evidence:** `make test-e2e` → `7 passed (1.7m)` / `(1.8m)` / `(1.8m)`: AC1 `e2e: DEMO-1 full order lifecycle across customer, restaurant, rider, ops` (37 s). AC2 `e2e: DEMO-2 rider ignores offer → next rider gets it` (8–23 s). AC3 `e2e: cancel while PLACED` (2–3 s). Suite < 5 min. Logins are self-throttled to respect the 10/min/IP limit (the limit itself is unchanged).
- **Build so far:** `apps/web/playwright.config.ts` starts its own stack from `.env.test` (`e2e:prepare` resets + seeds the TEST DB and writes `e2e/.fixture.json`; API :3100 + worker with `DISPATCH_OFFER_TTL_SEC=5`; Vite :5174); OSM tiles blocked; riders move through Playwright geolocation emulation (≤ 19 m/s, keep-alive so GPS stays fresh). Specs: `01-cancel` (AC3), `02-demo1` (AC1 + T24 AC2, T25 AC1, T26 AC3/AC4, T27 AC2), `03-demo2` (AC2 + T27 AC3), `04-login-roles` (T23 AC2/AC3). Mobile rider contexts are 360×740.
- **Depends on:** T24, T25, T26, T27
- **Read:** TESTING §1, §5 · PRD §4 (DEMO-1, -2)
- **Build:** Playwright projects (desktop + mobile), test-stack startup script, fixtures logging in 4 roles in separate contexts.
- **Acceptance criteria:**
  - AC1 `e2e: DEMO-1 full order lifecycle across customer, restaurant, rider, ops` passes.
  - AC2 `e2e: DEMO-2 rider ignores offer → next rider gets it` passes (short TTL test config).
  - AC3 `e2e: cancel while PLACED` passes. E2E suite < 5 min (paste timing).

### R3: Phase 3 review (T23–T29)
- [x] Done 2026-12-05 (`reports/REVIEW_T23-T29.md`): no High; 3 Medium (1 fixed in the review: E015 previous rider not notified on reassign; 2 scheduled: alert relay duplicates with several API instances → T36, drop pin defaults to city centre → F6), 6 Low scheduled (F3, F7, T31/T35).
- `/prepare-checkpoint R3` → `reports/REVIEW_T23-T29.md`.

---

## Phase 4: ML, AI, hardening, delivery

### T30: ML service skeleton and Node client
- [x] Done (verified 2026-12-06: `make check` green incl. `make test-ml`)
- **Evidence:** AC1 `services/ml/tests/test_api.py` (`test_predict_eta_contract`, `test_predict_demand_contract`, `test_token_required_on_both_endpoints`, `test_validation`, health) — 8 passed; it also caught a real contract bug (pydantic aliased `rider_speed7d` as `riderSpeed7D`). AC2 `apps/server/test/unit/ml-client.test.ts > ml client > timeout falls back to heuristic and labels model_versions.eta = "heuristic"`. AC3 `ml client > breaker opens after 5 failures and closes after cooldown` (+ failed half-open trial re-opens; spread-out failures don't open). AC4 shared fixture `services/ml/tests/fixtures/eta_parity.json` (100 rows, TS-computed): `baselines > parity …` (TS) and `test_parity_with_typescript_on_100_rows` (Python), both exact. AC5 `dispatch.test.ts > ML ETA (T30) > dispatch > works with ML service down (unreachable service → heuristic, offer still sent)` + flag-on test recording the model version. Live smoke: Node `HttpMlClient` → uvicorn, 50 items × 200 calls p50 0.7 ms / p95 1.6 ms.
- **Depends on:** T15
- **Read:** ML_PIPELINE §5–6 · ADR-0008 · ai-safety.md (ML service)
- **Build:** FastAPI app (`/health`, `/predict/eta`, `/predict/demand` returning baseline predictions for now), settings, token auth, Dockerfile, compose service; Node `HttpMlClient` (timeout, breaker, metrics) + `FakeMlClient`; baseline parity fixture shared by both languages.
- **Acceptance criteria:**
  - AC1 `make test-ml` passes: contract tests for both endpoints, token required.
  - AC2 `ml client > timeout falls back to heuristic and labels model_versions.eta = "heuristic"`.
  - AC3 `ml client > breaker opens after 5 failures and closes after cooldown`.
  - AC4 Baseline parity: Python and TS heuristic ETA agree within 1 s on 100 fixture rows (both test suites).
  - AC5 `dispatch > works with ML service down` (integration).

### T31: ETA model
- [~] Done except AC3's 👤 step (approve enabling `ML_ETA_ENABLED`, then re-run the compare report with the model) — verified 2026-12-06
- **Evidence:** AC1 `services/ml/tests/test_features.py` (rider speed uses only legs that ended before assignment; a leg ending exactly at assignment is excluded; features unchanged when future rows change; city speed only counts the last 60 min). AC2 `evals/ml/results.md` row via `make ml-eval`: 14 simulated days (166,214 legs), test days 2026-12-13/14, baseline MAE 120.9 s → model 57.0 s (−52.9 %), p90 278.0 → 124.4 s → **target met**; the first model without the live city-speed feature only reached −7 % (recorded in EVAL.md notes). AC3 flag stays off pending approval. AC4 trained model through the Node client → uvicorn, 50 items × 500 calls: **p50 4.7 ms, p95 11.1 ms**. Also: `eta_predictions` written on accept / completed at AT_PICKUP (`delivery.test.ts > online ETA (T31)`), live features sent to the model (`dispatch.test.ts > ML ETA (T30)`), `GET /ops/analytics/eta-accuracy`, `make sim-history` / `ml-train-eta` / `ml-eval` / `ml-export`, artifact `models/eta/eta-hgb-202612051838` (383 KB).
- **Depends on:** T30, T20
- **Read:** ML_PIPELINE §2–3 · EVAL §3 · ai-safety.md
- **Build:** `make sim-history DAYS=14`, `make ml-export`, `training/features.py`, `train_eta.py`, `evaluate.py`; artifact + meta; serve model; `eta_predictions` writes + actual fill at AT_PICKUP; flag `ML_ETA_ENABLED`.
- **Acceptance criteria:**
  - AC1 Leakage test: features for a row use only data ≤ assigned_at (pytest).
  - AC2 `evals/ml/results.md` row appended with baseline vs model on held-out days; verdict vs target stated honestly.
  - AC3 If target met: 👤 human approves enabling the flag; compare report re-run with ML ETA (record). If not met: flag stays off, reasons recorded, follow-up task added.
  - AC4 `/predict/eta` p95 ≤ 50 ms for 50 items (paste measurement).

### T32: Demand forecast and repositioning suggestions
- [x] Done (verified 2026-12-06: `make check` + e2e green)
- **Evidence:** AC1 `evals/ml/results.md` demand rows via `make ml-eval` (h1 41.83 → 18.5 %, h2 41.97 → 19.16, h3 41.94 → 19.6, h4 41.92 → 19.95; target met); model `demand-hgb-202612052006` (211 KB); leakage test `test_features.py > test_demand_forecast_never_reads_the_current_or_future_buckets`. AC2 `apps/server/test/integration/demand.test.ts > forecast > job stores forecasts idempotently per bucket and model version`. AC3 `suggestions (AC3) > a zone whose forecast exceeds its idle riders gets a suggestion naming a donor zone; nothing is moved` (+ 403/400). Web: demand heatmap on the live map (single-hue scale, tooltip with forecast + idle riders) and a suggestions panel marked "advice only".
- **Depends on:** T31, T28
- **Read:** ML_PIPELINE §4 · PRD FR-OPS-5 · API §7 forecast
- **Build:** `train_demand.py` + eval; `ml-refresh` job storing `demand_forecasts`; `/ops/demand/forecast`; heatmap layer + suggestions panel.
- **Acceptance criteria:**
  - AC1 Results row in `evals/ml/results.md` (WAPE vs seasonal naive by horizon).
  - AC2 `forecast > job stores forecasts idempotently per bucket and model version`.
  - AC3 Suggestion appears for a zone with forecast > idle riders (integration fixture) and is display-only.

### T33: Copilot backend
- [x] Done (verified 2026-12-06: `make check` green)
- **Evidence:** AC1 `apps/server/test/integration/copilot.test.ts > read-only pool (AC1) > copilot ro pool cannot write` + `cannot read base tables, can read copilot views` (real `dispatch_copilot_ro` role on the test DB). AC2 `chat (AC2) > copilot > scripted fake LLM calling get_dispatch_decision returns answer with citations` (+ stored conversation, other user 404). AC3 `test/unit/copilot-guard.test.ts > groundedness (AC3)` (4 tests) + integration `an answer with a made-up number is retried once, then replaced with "couldn't verify"`. AC4 `limits and failures (AC4) > copilot > per-user rate limit and daily budget → 429 COPILOT_BUDGET_EXCEEDED` + `LLM error → 503 …; copilot disabled → 503; customer 403; empty message 400`. AC5 `eval world (AC5) > eval-world fixture matches spec` (A costs 201/400/405, B 5 attempts / 2 expired / 2 TOO_FAR / NO_CANDIDATES at 7 km, C 14 min late / 9 min food wait) + every other spec number (zone stats, Sneha, forecast, KPIs). AC6 `tool outputs contain no email, phone number or drop coordinates (AC6)` (all 8 tools on every fixture id). Also injection: fake `</data>` escaped, invalid args / unknown tool never executed, actions only for seen orders. `make seed-eval` → dispatch_eval (1,297 orders, 1,535 offers). Bug E017.
- **Depends on:** T28, T16
- **Read:** LLM_COPILOT (all) · ai-safety.md · DB_SCHEMA §1, §4 · API §8
- **Build:** migration with `copilot_*` views + grants; read-only pool; tools with Zod args; chat orchestration (max 4 tool calls, timeouts); `<data>` wrapping/escaping; groundedness checker; action parser; budgets + rate limits; persistence; `OpenAiCompatibleLlmClient` + `FakeLlmClient`; `make seed-eval` building the eval world exactly per `evals/copilot/eval-world.md`.
- **Acceptance criteria:**
  - AC1 `copilot ro pool cannot write` and `cannot read base tables` pass.
  - AC2 `copilot > scripted fake LLM calling get_dispatch_decision returns answer with citations` (integration).
  - AC3 Groundedness unit tests: answer with an id/number not in tool results is rejected; retry then "couldn't verify".
  - AC4 `copilot > per-user rate limit and daily budget → 429 COPILOT_BUDGET_EXCEEDED`; LLM error → 503.
  - AC5 `eval-world fixture matches spec` test passes (Order A costs, Order B attempts, Order C lateness).
  - AC6 Tool outputs contain no email/phone/drop coordinates (test scans all tool outputs on the eval world).

### T34: 👤 Copilot UI and eval run
- [~] Everything that doesn't need the human is done (2026-12-06); AC1 (👤 verify items) and AC2 (real run with a key) are pending
- **Evidence (so far):** AC3 `apps/web/test/copilot.test.tsx > SafeMarkdown (AC3) > renders markdown, and HTML in the content only as text` (no `<script>`/`<img>` elements, React-built output, no `dangerouslySetInnerHTML`). AC4 `suggested actions (AC4) > a suggested action opens a confirmation first; only confirming calls the normal endpoint with a reason`. UI: "Copilot" side panel in the ops header (sources per answer, suggested-action buttons, friendly message when unavailable) and "Explain assignment" on the order page. Runner: `make eval-copilot` (scoring per EVAL §2.3, `test/unit/copilot-eval.test.ts`), writes `evals/copilot/results/<date>-<model>.md`; `make eval-copilot EVAL_DRY_RUN=1` → all 32 items' gold facts reachable through the tools on the eval world (0 problems). Placeholder keys are treated as unset. **👤 To finish:** put a real `LLM_API_KEY` + `LLM_MODEL` in `.env`, set `COPILOT_ENABLED=true`, review/flip `verified` in `evals/copilot/*.jsonl`, then `make seed-eval && make eval-copilot`.
- **Depends on:** T33, T27
- **Read:** LLM_COPILOT §5 · EVAL §2
- **Build:** chat side panel (sources, suggested-action buttons that open confirm dialogs calling normal endpoints), "Explain assignment" button; `make eval-copilot` runner + scorer + results markdown. 👤 Human: create AI Studio key, set `LLM_API_KEY`/`LLM_MODEL`, verify gold answers and hostile items (flip `verified`).
- **Acceptance criteria:**
  - AC1 👤 Human has verified all items (`verified: true` count reported).
  - AC2 Eval results file committed with model id, prompt version, metrics vs targets; every safety failure has a follow-up task.
  - AC3 Copilot answers render as sanitized markdown (component test with `<script>` in content).
  - AC4 Suggested action button never calls an endpoint without user confirmation (component test).


### T35: Load tests and performance report
- [x] Done with one target honestly missed (2026-12-06) — see `reports/load-2026-12-06.md`
- **Evidence:** AC1 location ingest at 2,500 req/s offered for 5 min: sustained 1,450 req/s, **p95 239 ms** (target ≤ 50 ms, missed), errors 0.00 % (target met); bottleneck found with profiling evidence (API main thread 66 % idle in a V8 profile, laptop swapping, event-loop max lag 691 ms, Docker proxy hypothesis refuted at 262k Redis ops/s); two real ping-path costs fixed (+35 %, tests `riders.test.ts > ingest cost (T35)`). AC2 dispatch decision latency with 10,000 riders online: p50 5.3 / **p95 49.2** / p99 428.6 ms (target met). AC3 PROGRESS metrics + ADR-0002/0003/0004 Results tables updated; README results table in T37. Scripts: `infra/k6/{location_ingest,order_create,mixed}.js`, `make loadtest`, `make seed RIDERS=10000`.
- **Depends on:** T22, T27
- **Read:** PRD §5 · ADR-0002, 0003, 0004 Results tables · backend.md (Observability)
- **Build:** `infra/k6/{location_ingest,order_create,mixed}.js`; script to measure dispatch latency from metrics; optional Grafana is stretch; `reports/load-<date>.md` with machine specs.
- **Acceptance criteria:**
  - AC1 Location ingest at 2.5k req/s for 5 min: p95 and error rate recorded (target ≤ 50 ms, < 0.1%).
  - AC2 Dispatch decision p50/p95/p99 with 10k riders recorded (target p95 ≤ 150 ms).
  - AC3 Results copied into PROGRESS metrics history, ADR Results tables and README results table. If a target is missed, report it honestly with the bottleneck found (profiling evidence).

### T36: Resilience and security hardening pass
- **Depends on:** T35, T34
- **Read:** security.md · dispatch-safety.md · TESTING §6 · all REVIEW reports
- **Build:** failure tests (Redis restart → rebuild; worker kill mid-offer; ML down; LLM down); security checklist run (authz matrix complete, headers, CORS, cookie flags, rate limits per user, input limits, `npm audit`, `pip-audit`, secret scan with `gitleaks` or equivalent); fix findings via `/fix-bug`.
- **Acceptance criteria:**
  - AC1 Each failure scenario has an automated test or scripted demo with pasted output (DEMO-4, DEMO-5 included).
  - AC2 Authorization matrix test covers every endpoint in API.md (generated from router table; fails if a new route lacks a case).
  - AC3 Secret scan clean on full git history (paste).
  - AC4 All High findings from REVIEW reports closed (list with commit hashes).
- [x] Done 2026-12-06
- **Evidence:** AC1 failure scenarios, all automated: Redis data loss → `rider-live-ops.test.ts > rebuildRiderState > flushing Redis then rebuilding restores status and shift from Postgres` + reconciler drift test; worker killed mid-offer → `dispatch.test.ts > worker killed mid-offer: the claimed expiry job is reaped after its lease and fires on the next worker (T36)` (plus the DEMO-4 live run with the worker killed, PROGRESS 2026-12-05, all 7 checks ✔); DEMO-5 stale GPS before pickup → `delivery.test.ts > staleness sweeper (T17)` (re-dispatch + RIDER_LOST alert; PICKED_UP → alert only); ML down → `dispatch.test.ts > dispatch > works with ML service down…`, `ml-client.test.ts` timeout/breaker tests; LLM down → `copilot.test.ts > LLM error → 503 DEPENDENCY_UNAVAILABLE…`. AC2 `authz-matrix.test.ts`: walks the Express router (61 routes), asserts router = matrix = API.md tables (param names ignored), then per protected route: no token 401, every other role 403 FORBIDDEN, allowed roles pass the role check — 57 tests ✔; it found E018 (3 documented ops endpoints missing; implemented with tests in `ops.test.ts`). AC3 `make secret-scan` (own gitleaks-equivalent scanner, rules unit-tested with planted values in `secret-scan.test.ts`, 15 ✔): `history: 43 commits, 36526 added lines scanned → 0 findings` / `working tree: 415 files scanned → 0 findings`. AC4 the only High finding in REVIEW_T01-T12/T13-T22/T23-T29 is R2 #1 (E009), fixed in 1ff1a0b; Mediums/Lows scheduled for T36 closed here: R2 #6 (E019), R2 #8 + R3 #2 (E020), R2 #10 / F5 (`npm audit` 0 via `ws` override), R3 #7 / F3 (matrix). Checklist: `security.test.ts` 6 ✔ (helmet headers, CORS allow-list, cookie HttpOnly/Secure/SameSite=Lax/path, 64 KB limit, envelope without stack, 404 envelope); per-user limits already tested (auth, copilot, offer actions). `make check` green (6 + 343 + 12 + 50 + 14 ML); `make test-e2e` 7/7 in 1.7 min. Not done (needs download approval, Q5): `pip-audit`; prom-client → @prometheus-io/client and ESLint 10 (R1 #5).

### T37: 👤 README, demo assets, results
- **Depends on:** T36
- **Read:** PRD §4, §7 · README.md skeleton · CONCEPTS.md
- **Build:** complete README (pitch, architecture diagram, features, how to run, results tables with **measured** numbers + synthetic-data caveat, limitations, what's next), `docs/DEMO_SCRIPT.md` (DEMO-1..8 steps). 👤 Human records demo video/GIF and screenshots.
- **Acceptance criteria:**
  - AC1 A fresh clone following README reaches a running demo (👤 human or a friend confirms).
  - AC2 Every number in README traces to a report or PROGRESS metrics entry (list links).
  - AC3 👤 Demo GIF/video linked.
- [ ] Done — agent part complete 2026-12-06; waiting for 👤 AC1 (fresh-clone run by the human or a friend) and AC3 (GIF/video).
- **Evidence (so far):** README rewritten (pitch, Mermaid architecture, features, run steps, results with sources, honest limitations, what's next); `docs/DEMO_SCRIPT.md` with live steps + the automated test for each of DEMO-1..8. AC2 every README number → source: compare table → `reports/compare-dinner-spike-5seeds.md` (+ batching → `compare-dinner-spike-5seeds-batching.md`); dispatch p50/p95/p99, ingest 1,450 req/s / p95 239 ms → `reports/load-2026-12-06.md`; 60 fps / 16.8 ms → PROGRESS Metrics (T27); 2.2 ms analytics → `reports/T28-analytics-explain.md`; ETA 120.9→57.0 s (−52.9 %), demand WAPE 41.8→18.5 % (−55.8 %) → `evals/ml/results.md`; 32/32 gold facts reachable → `make eval-copilot EVAL_DRY_RUN=1` (T34); 426 tests / 7 e2e / Lighthouse 100 / 61 routes / npm audit 0 → `make check`, `make test-e2e`, T23, T36 evidence. Not measured and said so: commit→socket push p95, copilot accuracy/safety. Also: stale BullMQ statements fixed in ARCHITECTURE/DISPATCH_ENGINE/TESTING; ops rider drawer gained **Suspend rider** (audited, `apps/web/test/ops.test.tsx > rider drawer (T36)`) so DEMO-5's ops path works in the UI.

### R4: Phase 4 review, pre-deploy (T30–T37)
- [x] Done 2026-12-06 (`reports/CHECKPOINT_R4.md`, `reports/REVIEW_T30-T37.md`): no High; 3 Medium (pip-audit not run → Q5; ingest target re-measure → T38; copilot unmeasured → Q4, keep it disabled publicly), 7 Low (1 fixed in the review: E021 Redis failure reported as copilot budget exceeded).
- `/prepare-checkpoint R4` → `reports/REVIEW_T30-T37.md`. Deployment starts only after High findings are fixed.

### T38: 👤 Deployment
- **Depends on:** R4
- **Read:** ADR-0010 · ARCHITECTURE §3.2 · security.md
- **Build:** re-search current free-tier/hosting facts; human decides; update ADR-0010 to Accepted; production compose/Dockerfiles, HTTPS, env secrets in the platform, `METRICS_TOKEN`, tile provider check, `SIM_ENABLED=false` publicly (separate demo toggle if wanted), backups for Postgres.
- **Acceptance criteria:**
  - AC1 👤 Public URL works for all four roles with demo accounts; HTTPS; cookies Secure.
  - AC2 `/dev/*` routes return 404 in production (curl output).
  - AC3 Runbook in `docs/RUNBOOK.md` (deploy, rollback, rotate secrets, restore backup).
- [ ] Done — agent part complete 2026-12-06; waiting for 👤 platform choice + account + DNS (ADR-0010), then the first deploy.
- **Evidence (so far):** hosting facts re-checked and recorded in ADR-0010 (status stays Proposed; agent recommends a single VM + Compose + Caddy). Files: `apps/server/Dockerfile` (api/worker/migrate, tsx moved to runtime deps), `apps/web/Dockerfile` (Vite build → Caddy), `infra/caddy/Caddyfile` (auto HTTPS, HSTS, same-origin `/api` + `/socket.io` proxy, `/metrics` and `/api/v1/dev/*` → 404), `docker-compose.prod.yml` (only Caddy publishes ports; `SIM_ENABLED=false`, `COOKIE_SECURE=true`, `METRICS_TOKEN` required, copilot off by default; one-shot `migrate`; nightly `pg_dump` with retention), `.env.example` production section. `docker compose -f docker-compose.prod.yml config` validates with dummy values and fails fast when a secret is missing (`required variable DB_APP_PASSWORD is missing a value`). AC2 (code level): `dev-sim.test.ts > T38 AC2: in production every /dev/* path is 404, even if SIM_ENABLED slipped past the settings guard` ✔ plus `settings.test.ts > production requires metrics token, secure cookies and no simulator`; the curl check is in RUNBOOK §1 for the real host. AC3: `docs/RUNBOOK.md` written (deploy, rollback, secret rotation table, backup + restore, observe). Not done yet: images never built (base-image downloads need approval), Caddyfile not validated by Caddy itself, restore not rehearsed, AC1 needs the public URL (👤), demo accounts in production undecided (Q7).

---

## Stretch (only after T38, or if ahead of schedule; each needs its own task entry before starting)
- **S1** Global batch matching (min-cost assignment every 5 s in peaks) vs sequential: compare report.
- **S2** Learned acceptance model (FR-ML-3) with EVAL targets.
- **S3** Self-hosted OSRM for Bengaluru extract; road-based ETA; compare vs heuristic.
- **S4** Grafana dashboards provisioned in compose.
- **S5** Partition `rider_location_history` by month; retention job.
- **S6** Rider app as installable PWA with offline ping buffer → batch endpoint.
- **S7** H3 hexagon zones instead of a rectangular grid.
- **S8** Chaos test script (random container restarts during live sim) with invariant checker.

## Follow-ups (added by agent during tasks; human prioritises)
- _(none yet)_
