# PROGRESS

> The agent reads this first in every session and updates it at `/finish-task`. Keep it truthful; it is the project's memory.

## Current state
**Phase 1 is done and verified** (2026-12-05): `make check` is green on the human's Mac (lint, typecheck, 6 shared + 116 server tests). R1 review is in `reports/REVIEW_T01-T12.md`.
**Phase 2 Drop A (T13–T18) is verified** (`make check` green, 160 tests, commit 20f0d8b).
**Phase 2 is complete** (2026-12-05: T19–T22 verified, R2 closed; DEMO-4 green). Drop B history: code-complete (2026-12-05): offline simulator + compare reports, batching in engine and simulator, live mode with `/dev/sim/*` routes and a SQL invariant checker. In the build workspace: all pure unit tests pass (server domain + 12 simulator tests) and all compare reports were generated. **Next:** 👤 `make check` (new integration tests: sim-grid, batching, dev-sim; changed timing expectations in orders/dispatch tests), then the live run for T22 AC3/AC4, then R2.
**Phase 3 (T24–T29) is complete and verified** (2026-12-05): `make check` green (6 shared + 208 server + 12 simulator + 45 web tests) and `make test-e2e` 7/7 in 1.7 min (DEMO-1, DEMO-2, cancel, login by role) on its own test stack; 10k-rider map 60 fps. T23 done too (Lighthouse accessibility 100). R3 written (`reports/REVIEW_T23-T29.md`, E015 fixed). **Next:** Phase 4 (T30 ML service).
Working mode (since 2026-12-05): Claude Code runs on the human's Mac and runs `make check`, `make test-e2e` and live simulator runs itself (Node 26 via nvm; the non-interactive shell defaults to 24.4, see E007).

## Environment facts
| Item | Value | Verified on | By |
|---|---|---|---|
| Machine arch (`uname -m`) | _unknown_ (👤 fill: arm64 for Apple Silicon / x86_64) | | |
| Node.js | 26.x LTS (`.nvmrc`). **Minimum 24.7** because password hashing uses the built-in `crypto.argon2` (no native addon) | 2026-11-30 | agent |
| npm | _record at T01_ | | |
| Python | 3.12.x | | |
| Docker Desktop | _record at T01_ | | |
| Postgres/PostGIS image | `postgis/postgis:17-3.5` (amd64) or multi-arch `imresamu/postgis:17-3.5` on arm64. **Verify the tag exists** at T01 (ADR-0003) | | |
| Redis image | `redis:7-alpine` or newer; record exact tag | | |
| Express | 5.x (`latest` on npm) | 2026-11-30 (docs) | design |
| Vite / React / Tailwind | Vite 8.x · React 19.2.x · Tailwind CSS 4.2.x (≥ 4.2.2 for Vite 8 support) · @vitejs/plugin-react 6 (Vite 8 only) · React Router 8.x (v8 dropped `react-router-dom`; import from `react-router` and `react-router/dom`) | 2026-12-05 (web search) | agent |
| react-leaflet / leaflet | 5.0.x / 1.9.x (react-leaflet 5 requires React 19) | 2026-11-30 | design |
| BullMQ | 6.x (v6 released Jul 2026; check migration notes) | 2026-11-30 | design |
| TypeScript | `^5.9` pinned on purpose: TypeScript 7 (native) is out, but typescript-eslint needs the JS compiler API. Revisit when typescript-eslint supports TS 7 | 2026-11-30 | agent |
| Vitest / Zod | Vitest 4.1.x (supports Vite 8), Zod 4.4.x | 2026-11-30 (release notes) | agent |
| Other pinned versions | Ranges are in each package.json; the exact versions get locked by `package-lock.json` on first `npm install` (👤 commit it) | | |
| LLM endpoint | `https://generativelanguage.googleapis.com/v1beta/openai/` | 2026-11-30 (Google docs) | design |
| LLM model id | _👤 copy current free-tier Flash/Flash-Lite id from AI Studio at T34_ | | |
| Claude Code instruction files | `CLAUDE.md` imports `@AGENTS.md`; rules in `.claude/rules/*.md` with `paths:` YAML list frontmatter; skills in `.claude/skills/<name>/SKILL.md` with `disable-model-invocation: true` for workflows | 2026-11-30 (code.claude.com docs) | design |
| Dev URLs | API http://localhost:3000 · Web http://localhost:5173 · ML http://localhost:8001 | | |
| Deployed URL | _T38_ | | |

## Known issues
- K3: Idempotency (lib/idempotency.ts) stores the replayable response *after* the order transaction commits. A crash in between leaves the key "in progress" (retries get 409) until it expires after 24 h. Acceptable for now; follow-up F2.

## Questions for human
- Q4 (T34 👤): create a free AI Studio key, set `LLM_API_KEY`, `LLM_MODEL` (current free-tier Flash/Flash-Lite id; record it in Environment facts) and `COPILOT_ENABLED=true` in `.env`; review the 32 eval items in `evals/copilot/*.jsonl` and set `"verified": true` on the ones you agree with. Then the agent runs `make eval-copilot` and records results.
- Q3 (T31 AC3 👤): the ETA model met the EVAL target (−52.9 % MAE on held-out simulated days, `evals/ml/results.md`). Approve setting `ML_ETA_ENABLED=true` (and running `make dev-ml`)? After approval the agent re-runs the compare report with the model.
- Q1: resolved automatically: `infra/scripts/postgis-image.sh` picks the image from `uname -m`, so no answer needed.
- Q2 (T05): Create a GitHub repo (public recommended) and push, so CI runs. Commit `package-lock.json` first.

## Follow-ups
- F1: done in T15 (Redis delayed jobs, ADR-0013).
- F2: Store the idempotent response inside the same transaction as the order (K3).
- F5: Triage the 3 high-severity `npm audit` findings (appeared with the socket.io packages); fix or justify in an ADR (T36).
- F4: Socket payload Zod schemas in packages/shared/src/events.ts (validated by the web client in T23).
- F6 (R3 #3): Customer must place the map pin (or use their location) before checkout instead of defaulting to the city centre; e2e then clicks the map.
- F7 (R3 #4–5): `status=active` server filter for the ops map and the restaurant queue (both now read the newest 100 orders).
- F3: Add an authorization-matrix test generated from the router table (T36), extending the 4-route sample in auth.test.ts.

## Dependencies added
| Date | Package@version | Workspace | Why | Alternatives considered |
|---|---|---|---|---|
| 2026-12-06 | openai 6.49.0 | server | OpenAI-compatible Chat Completions client for the copilot (Gemini default), imported only by `clients/llm/openai-compatible.ts` (ADR-0009); human approved | raw fetch (more code, no typed tool calls) |
| 2026-12-06 | fastapi 0.165.2, uvicorn 0.55.0, pydantic 2.14.4, pydantic-settings 2.16.4, numpy 2.5.5, pandas 3.1.2, pyarrow 26.0.1, scikit-learn 1.9.1, psycopg[binary] 3.3.9 (+ dev: pytest 9.2.0, httpx 0.29.0, ruff 0.17.6, mypy 2.4.1, pandas-stubs) | services/ml | ML service + training (ADR-0008), pinned in requirements*.txt; human approved the downloads | LightGBM 4.7.0 installed but needs the `libomp` system library (not approved/installed) → scikit-learn `HistGradientBoostingRegressor` instead, as ML_PIPELINE §3 allows |
| 2026-11-30 | express ^5.1 | server | HTTP framework (ADR-0002) | NestJS, Fastify |
| 2026-11-30 | zod ^4.4 | shared, server | Request/response validation + shared contracts | valibot (smaller community) |
| 2026-11-30 | pg ^8.16 | server | Postgres driver, plain SQL (ADR-0012) | Kysely, Prisma |
| 2026-11-30 | ioredis ^5.6 | server | Redis client with Lua `eval`, pipelines, streams | node-redis |
| 2026-11-30 | jose ^6 | server | JWT sign/verify with injectable clock | jsonwebtoken (no ESM-first, sync API) |
| 2026-11-30 | pino ^9.7 (+ pino-pretty dev) | server | Structured logs with redaction | winston |
| 2026-11-30 | helmet ^8, cors ^2, cookie-parser ^1 | server | Security headers, CORS allow-list, refresh cookie | — (standard Express middleware) |
| 2026-11-30 | prom-client ^15 | server | Prometheus metrics | OpenTelemetry (heavier; maybe later) |
| 2026-11-30 | vitest ^4.1, supertest ^7, tsx ^4.20, @vitest/coverage-v8 | dev | Tests, HTTP tests, TS runtime, coverage | jest (slower ESM support) |
| 2026-11-30 | eslint ^9, typescript-eslint ^8, prettier ^3, globals, concurrently | root dev | Lint/format, run api+worker together | — |
| 2026-12-05 | socket.io ^4.8, @socket.io/redis-adapter ^8.3 (+ socket.io-client dev) | server | Realtime push (T18); Redis adapter for multiple API instances | ws (no rooms/acks), SSE (one-way) |
| 2026-12-05 | *(none)* instead of BullMQ | server | Own Redis delayed-job scheduler, ADR-0013 | bullmq |
| 2026-12-05 | react ^19.2.7, react-dom, react-router ^8.1, @tanstack/react-query ^5.101, leaflet ^1.9 + react-leaflet ^5, zod, socket.io-client | web | T23 web shell: UI, routing (React Router 8 = v7 API, needs React ≥ 19.2.7), server state, maps, realtime | Next.js (SSR not needed for a dashboard SPA), Redux (TanStack Query covers server state) |
| 2026-12-05 | vite ^8, @vitejs/plugin-react ^6 (Oxc, no Babel), tailwindcss + @tailwindcss/vite ^4.2, vitest, jsdom, @testing-library/{react,jest-dom,user-event}, @playwright/test, @types/{react,react-dom,leaflet} | web dev | Build, styling, component tests, browser smoke tests | webpack/CRA (deprecated), Cypress (heavier) |
| 2026-11-30 | *(none)* for argon2 / uuid | server | Built-in `crypto.argon2` (Node ≥ 24.7) and a 20-line UUID v7 in lib/ids.ts | argon2, uuid packages |

## Metrics history
| Date | Task | Metric | Value | How measured | Where recorded |
|---|---|---|---|---|---|
| 2026-12-06 | T35 | Location ingest, 10k riders, offered 2,500 req/s × 5 min | **missed**: 1,450 req/s sustained, p95 239 ms, 0 errors (target ≤ 50 ms) | k6 on the same 8 GB M3 laptop | reports/load-2026-12-06.md |
| 2026-12-06 | T35 | Dispatch decision latency, 10k riders online | p50 5.3 / **p95 49** / p99 429 ms (target p95 ≤ 150 ms) | dispatch_decisions.latency_ms during the run | reports/load-2026-12-06.md |
| 2026-12-05 | T27 | Ops live map while panning, 10k riders in the live index (5,000 drawn) | **60 fps**, worst frame 16.8 ms (target ≥ 30 fps) | `npm run e2e:perf -w @de/web`, headless Chromium, human's MacBook Pro | TASKS T27 |
| 2026-12-05 | T28 | Analytics summary query, 100k orders, 24 h / 1 h / one zone | 2.19 / 0.19 / 0.58 ms (index scans) | EXPLAIN ANALYZE on the test DB | reports/T28-analytics-explain.md |
| 2026-12-05 | T29 | E2E suite duration (7 tests) | 1.7–1.8 min (target < 5 min) | `make test-e2e`, 4 runs | TASKS T29 |
| 2026-12-05 | T19 | Offline sim wall time, dinner-spike, 2,000 riders, 3 simulated hours (~8.6k orders) | **12.8 s** max over 10 runs (target < 30 s) | `make compare`, build workspace (Node 22) | reports/compare-dinner-spike-5seeds.md |
| 2026-12-05 | T20 | SMART vs NEAREST, dinner-spike: rider wait at restaurant / late-or-undelivered / p90 delivery | −380 s / −1.9 pts / +0.5 min (all CIs exclude 0) | 5 paired seeds, bootstrap CI | docs/EVAL.md §4 |
| 2026-12-05 | T21 | Batching on, dinner-spike: batched share / late-or-undelivered | 3.2% / −0.8 pts | 5 paired seeds | docs/EVAL.md §4 |
| 2026-12-05 | T15 | Dispatch attempt p95, 1,000 riders nearby (search + score + reserve + DB writes) | **3.8 ms** (target ≤ 150 ms) | `dispatch.test.ts` latency test, 20 attempts, human's MacBook Pro, test containers | this table |

## Log
- 2026-12-06: T35 load tests (k6 v2.3.0, installed with approval). Dispatch p95 49 ms with 10k riders (met). Ingest target missed on the laptop; profiling showed the API idle 66 % with the machine swapping; fixed two real costs on the ping path (general limiter applied to pings against API.md; EVAL → EVALSHA) for +35 %. Incident: k6 copied 10k tokens into every VU, grew to ~9 GB and made the human's Mac lag; all load processes stopped on request; scripts now share tokens via SharedArray, max 300 VUs; full-scale runs need the human's OK (or another machine).
- 2026-12-06: T34 (non-human part): copilot side panel + Explain assignment, React-built safe markdown, confirmation before any suggested action, eval runner/scorer + dry-run (all 32 gold facts reachable). Incident: the first `make eval-copilot` treated the `.env` placeholder key as real and sent the 32 synthetic eval questions to Gemini with that dummy key (all rejected, no real data, no key exposed); placeholders now count as unset (settings test) and the junk results file was deleted.
- 2026-12-06: T33 copilot backend: migration 0006 (PII-free views for the read-only role + conversation tables), 8 Zod-validated tools on the RO pool, `<data>` wrapping with escaping, groundedness check with one retry, action parser, PII redaction, per-user/day limits + global token budget (429), 503 when off/down, persistence + metrics, FakeLlmClient + OpenAiCompatibleLlmClient. Eval world built to the spec's exact numbers (`make seed-eval`). Copilot stays off (`COPILOT_ENABLED=false`) until the human adds a key (T34). Bug E017.
- 2026-12-06: T32 demand forecast: shared lag/rolling features, recursive 4-step HistGradientBoosting (Poisson), WAPE 18.5 % vs seasonal naive 41.8 % at h=1 (target met). Worker `ml-refresh` every 5 min → `demand_forecasts` (idempotent upsert); `/ops/demand/forecast` with display-only suggestions (forecast > idle riders × 2 orders/h); live-map heatmap + suggestions panel.
- 2026-12-06: T31 ETA model. `make sim-history DAYS=14` (simulator gained fleetSeed/dayOffset/recorder hooks + `full-day` scenario; 3.4–5.7 s per simulated day). Model: sklearn HistGradientBoosting on log(actual/baseline), features shared by training and serving. First version −7 % MAE (rain unexplained) → added leakage-safe `city_speed_ratio_60m` → −52.9 %, target met; flag stays off pending Q3. Node side: migration 0005, predictions on accept, actuals at AT_PICKUP, rider/city speed features from `eta_predictions`, online accuracy endpoint. Pydantic contract bug caught earlier (riderSpeed7D) — no new bugs this task.
- 2026-12-06: Human: "complete all tasks; API key etc. later" and approved Python/npm/k6 downloads. T30 done: FastAPI service (health, /predict/eta, /predict/demand with baselines; X-ML-Token), Node `HttpMlClient` (150 ms timeout, breaker 5/30 s → 30 s, metrics `ml_call_duration_seconds` / `ml_fallback_total`, all-or-nothing fallback), `FakeMlClient`, baseline client when no service is configured; engine uses ML ETAs only when `ML_ETA_ENABLED`. Decision: scikit-learn instead of LightGBM (libomp missing). Docker image defined (profile `ml`) but not built (would pull a base image).
- 2026-12-05: T23 closed: Lighthouse 12.6.0 (run with npx, human approved; not a project dependency) scored login accessibility 91 → fixed primary-button contrast (brand-700) → 100. Report in `reports/lighthouse/`.
- 2026-12-05: Phase 3 built (T24–T29, one commit each) and verified. New server endpoints: `/orders/:id/tracking`, `/rider/shift`, ops orders/detail/reassign/zones/riders/audit, analytics summary + timeseries (30 s Redis cache), versioned dispatch config, alerts + live relay; migration 0004 (analytics indexes). Decisions: charts are hand-written SVG (no chart dependency); ops rider layer is one imperative Leaflet canvas layer (markers reused, ≤ 2 redraws/s); reassign to a *specific* rider not offered in v1 (API.md); utilisation KPI is an approximation (documented). E2E runs its own stack from `.env.test` (API :3100, web :5174, 5 s offers) and moves riders with Playwright geolocation; logins self-throttle to the unchanged 10/min/IP limit. Bugs: E013 (late flag NULL), E014 (wall-clock test fixture). Measurements: T28 EXPLAIN over 100k orders (0.2–2.2 ms, all index scans); T27 map 60 fps panning with 5,000 of 10,000 riders in view. Dependencies: none added (Chromium for Playwright downloaded with the human's OK).
- 2026-12-05: DEMO-4 live run (agent-run): worker killed and restarted mid-run, all 7 checks ✔ incl. LIVE-1, 0 API errors → **T22 and R2 closed; Phase 2 complete.** Found E012 (shift start ignored orders still in the bag; reconciler had repaired it). Next: T23 Playwright + Lighthouse, then T24 customer app.
- 2026-12-05: Moved from claude.ai chat to Claude Code running on the Mac: the agent now runs `make check` and live runs itself (use nvm Node 26; the non-interactive shell defaults to 24.4, see E007). First local `make check` of the R2 fixes + T23 web shell: fixed E010 (Node 26 web-storage global shadowed jsdom in web tests) and E011 (timing-dependent concurrent accept/cancel test). **`make check` green: lint, typecheck, 6 shared + 185 server + 12 simulator + 14 web tests.** Next: DEMO-4 live run (worker killed mid-run) to close T22/R2, then commit, then T23 e2e/Lighthouse and T24.
- 2026-12-05: Live run 3 green on errors and invariants (0 API errors, 11 deliveries in 25 min). Added LIVE-1 liveness check (+ test) for DEMO-4; simulated riders now start within 1.5 km of a kitchen.
- 2026-12-05: T23 web shell written (not yet installed or run): Vite 8 + React 19 + Tailwind 4 + React Router 8 + TanStack Query; in-memory auth store with refresh-cookie bootstrap; one `apiClient` (single shared refresh on 401, then logout; envelope → `ApiError`); socket client with token from the store; role guards + layout; login/register (demo account buttons); shared components (Button, Badge with text, Table, Drawer on native `<dialog>`, Countdown, MapBase, Loading/Empty/Error states); role areas are placeholders until T24–T27. Dev server proxies `/api` and `/socket.io` to the API (same origin, so the cookie works and no CORS in dev). Tests: 6 apiClient, 2 Countdown, 1 storage (AC3), 4 guard tests; Playwright smoke for AC2. Needs 👤 `npm install`.
- 2026-12-05: R2 review written (`reports/REVIEW_T13-T22.md`). Fixed during review: E009 (second-shift sweep), worker reconciler for Redis↔Postgres rider-state drift (`jobs/reconciler.ts`, 60 s, rebuild after two consecutive mismatches, metric `rider_state_repairs_total`), notifier skips the DB for non-BUSY riders and prunes its throttle map. Live driver: bounded concurrency (64), network retry, shift restart, clamped drops. New tests: E009 regression, 2 reconciler tests; realtime test now sets the rider BUSY like a real accept. Waiting for: `make check` + third live run. Starting Phase 3 (T23 web shell) in parallel.
- 2026-12-05: Drop B (T19–T22) written. Decisions: simulator imports server domain code by relative path and has no runtime deps; scenarios are TS objects (not JSON+Zod); separate RNG streams make strategy comparisons paired; headline metric "late or undelivered" avoids survivorship bias; restaurant popularity skew + idle drift added to the model (documented in SIMULATOR.md). Findings from the simulator: E006 (promise ignored peak speed, fixed); `DEFAULT_PICKUP_ETA_SEC` tuned 420 → 600 s (sweep 420/600/780 s on normal, dinner-spike, rider-shortage). Results are mixed and reported as such: SMART saves ~6–7 min of rider waiting per order and a third to a half of UNASSIGNABLE orders, but adds ~0.5 min delivery time and ~20–40 s food wait (EVAL §4). Live mode uses polling for offers at every scale; `/dev/sim/tokens` generalises `rider-tokens` to restaurants and customers. No new dependencies. First `make check`: 180/181 — one orders test still expected the old 420 s dispatch time (missed when the constant changed); expectation updated to 12:18 (ready 12:30 − 600 − 120).
- 2026-12-05: Drop A verified: `make check` green (6 shared + 154 server tests). npm audit reports 3 high-severity advisories after adding socket.io: to triage in T36 (follow-up F5). Starting Drop B (T19–T22).
- 2026-12-05: Phase 2 Drop A (T13–T18) written. Decisions: own delayed-job scheduler (ADR-0013); dispatch engine owns offer lifecycle; notifier runs in API process; rider hash gains `idle_since` for fairness. R1 findings 1 and 3 addressed (suspended riders excluded; E002/E003 regression tests).
- 2026-12-05: Phase 1 verified green; T01–T12 ticked; R1 review written (no High findings). Starting Phase 2 Drop A.
- 2026-12-05: First run on the human's Mac: `npm install` OK (353 pkgs, 0 vulns), docker started. Prettier reformatted 43 files; fixed 1 tsc + 1 eslint error (E004). Lint and typecheck verified clean by the agent via the device shell. Tests pending (need Docker on the Mac). Follow-ups: prom-client deprecated → @prometheus-io/client; ESLint 9 out of support → ESLint 10.
- 2026-11-30: Phase 1 build (T01–T12): monorepo, Docker infra, server skeleton, shared contracts, migrations and seed, CI, auth, restaurants, orders with idempotency, restaurant lifecycle, outbox relay and stream consumers, rider shifts and location ingest. Decisions: plain `pg` instead of Kysely (ADR-0012); 4-phase plan; built-in argon2. Bugs found and fixed while building: E001–E003. Verification: see Current state. Commits are one per task, reconstructed in task order at the end of the session, so intermediate commits may not build on their own.
- 2026-11-30: Design: agent pack created (AGENTS/CLAUDE, rules, skills, docs, ADRs, evals, tasks). Decisions: food delivery; Node 26 + TS + Express 5; PostGIS + Redis GEO; Redis Streams + BullMQ; Leaflet + OSM; Python ML service with baselines; read-only copilot via OpenAI-compatible API (Gemini default); 4 web apps; deployment decided later.
