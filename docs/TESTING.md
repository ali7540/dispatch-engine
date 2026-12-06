# Testing strategy

Rules (hard constraints): `.claude/rules/testing.md`. This doc explains the setup.

## 1. Test pyramid
| Layer | Tool | Scope | Uses | Speed target |
|---|---|---|---|---|
| Unit | Vitest | `src/domain/**`, `src/lib/**`, pure web logic, Python features | nothing external; fixed clock + seeded RNG | whole suite < 10 s |
| Integration | Vitest + Supertest | routes→service→repo, Lua scripts, outbox relay, consumers, jobs, socket gateway | `dispatch_test` Postgres + Redis DB 15 (docker-compose.test.yml), fakes for ML/LLM | < 90 s, serial |
| Contract | Vitest / pytest | Zod schemas vs API.md examples; ML API request/response; socket payloads | none | fast |
| E2E | Playwright | cross-role flows in the browser | full stack against the test DB, `FakeMlClient`, `FakeLlmClient`, accelerated timers (`OFFER_TTL_SEC=5` via test settings) | < 5 min |
| Simulation | simulator offline mode | determinism, invariants, strategy metrics | in-process | < 2 min per scenario |
| Load | k6 | location ingest, order create, dispatch latency, socket fan-out | dev stack | manual (`make loadtest`) |
| Evals | scripts | copilot quality + safety, ML vs baseline | real LLM key (👤) / exported data | manual (`make eval`) |

## 2. Test resources
- `docker-compose.test.yml`: `postgis` on **5433** (db `dispatch_test`, tmpfs), `redis` on **6380** (tmpfs). Started by `make test` if not running.
- `.env.test` (committed, no secrets): `DATABASE_URL=postgres://dispatch_app:dispatch_app@localhost:5433/dispatch_test`, `DATABASE_URL_COPILOT_RO=...dispatch_copilot_ro...@localhost:5433/dispatch_test`, `REDIS_URL=redis://localhost:6380/15`, `JWT_SECRET=test-only-secret-...`, `LLM_*` empty.
- **Guard:** `settings.ts` throws `Refusing to run tests against non-test resources` if `NODE_ENV=test` and the DB name doesn't end in `_test` or the Redis URL doesn't end in `/15`. Unit test proves the guard throws.
- Migrations run once per test session (`globalSetup`), roles created by `test/helpers/db-roles.sql`.

## 3. Dependency injection
```ts
// test/helpers/deps.ts
export function testDeps(overrides: Partial<AppDeps> = {}): AppDeps {
  return { settings: testSettings(), db: testDb(), dbCopilotRo: testRoDb(), redis: testRedis(),
           queues: testQueues(), clock: new FixedClock('2026-12-01T12:00:00Z'), rng: new SeededRng(42),
           ml: new FakeMlClient(), llm: new FakeLlmClient(), logger: silentLogger(), ...overrides };
}
```
`buildApp(testDeps())` → Supertest. Delayed jobs run deterministically with `t.runJobs()` (the real ADR-0013 scheduler on the test Redis, driven by the fixed clock), asserting on **the same Redis/DB** the code writes to.

## 4. Test data
- Factories in `test/helpers/factories.ts`: `makeUser`, `makeRestaurant`, `makeRider({at, status, gpsAgeSec})`, `makeOrder({status})`, each inserting via repos into the test DB and returning typed rows. Riders also write their Redis hash/GEO entries.
- Fixture worlds for scoring: `test/fixtures/worlds/*.ts` (tiny grids, 3–10 riders, hand-computed expected ranking in comments).
- Cleanup: `resetDb(['orders','offers',...])` (TRUNCATE … RESTART IDENTITY CASCADE) in `beforeEach`; `redis.flushdb()` on DB 15 only (function asserts the db index is 15 before flushing).
- No shared mutable state between files; integration suite runs in a single fork.

## 5. What is mocked vs real
| Dependency | Unit | Integration | E2E | Load/sim live |
|---|---|---|---|---|
| Postgres | — | real (test DB) | real (test DB) | real (dev DB) |
| Redis | — | real (test DB 15) | real | real |
| Delayed jobs (ADR-0013) | — | real on test Redis, run via `t.runJobs()` after moving the FixedClock | real | real |
| ML service | Fake | Fake (+ one contract test against a stub HTTP server) | Fake | real if running, else fallback |
| LLM | Fake | Fake (scripted tool calls) | Fake | not used |
| Clock | Fixed | Fixed/controllable | real with short TTLs | real |
| OSM tiles | — | — | blocked (route intercepted, blank tile) | real |

## 6. Required test categories (checked at review checkpoints)
- `invariant:` tests for INV-1..9 (dispatch-safety rules).
- Concurrency tests: parallel accepts on the same offer; two dispatches racing for one rider; double-submit with same Idempotency-Key; concurrent refresh-token reuse.
- Authorization matrix: for each endpoint, every role that must be denied gets 403/404 (table-driven test).
- Failure tests: ML timeout → heuristic; LLM down → 503; Redis restart → `rebuildRiderState`; worker killed mid-offer → expiry job still fires after restart.
- `regression:` tests for every ERRORS.md entry.

## 7. Coverage
Not a goal by itself. Expect ≥ 90% lines in `src/domain/**` (enforced in CI), ≥ 70% overall server. A coverage drop in `domain` fails CI.

## 8. CI (GitHub Actions)
Jobs: `lint+typecheck` → `unit` → `integration` (service containers: postgis + redis) → `e2e` (on main only, or label) → `ml` (pytest) → `audit`. Required for merge: all but e2e on PRs.
