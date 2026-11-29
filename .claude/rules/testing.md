# Testing rules (all tasks)

Full strategy: `docs/TESTING.md`.

## Isolation (hard rules)
- Tests use **only** `dispatch_test` Postgres (port 5433 from `docker-compose.test.yml`) and Redis **DB 15** on the test Redis (port 6380). `settings.ts` throws at startup if `NODE_ENV=test` and `DATABASE_URL` does not end with `_test` or `REDIS_URL` does not end with `/15`. Never weaken this guard.
- Build the app with `buildApp(testDeps())` from `test/helpers/deps.ts`. Never import the real singleton clients in tests.
- LLM and ML clients are **always fakes** in unit/integration/e2e tests (`FakeLlmClient`, `FakeMlClient`). Real calls happen only in `make eval` and only with explicit human-provided keys.
- Clock and RNG are injected (`FixedClock`, `SeededRng`). No `setTimeout`-based waiting for business logic; use fake timers or BullMQ test helpers.
- Each integration test file truncates the tables it uses in `beforeEach` via `resetDb(tables)` and flushes Redis DB 15. Integration tests run with `--pool=forks --poolOptions.forks.singleFork` (serial) to avoid cross-test interference.
- Assert on the **same resource the code wrote to**: if the code writes to Redis key `rider:{id}`, the test reads that key from the injected test Redis, not from a different client or DB.

## What to test
- Domain (`src/domain/**`): exhaustive unit tests. State machines test every allowed transition and that every disallowed transition throws. Scoring tests use small fixture worlds with hand-computed expected rankings.
- Endpoints: at least happy path, 401/403 (wrong role or wrong owner), 400 validation, and the main domain error (e.g. 409 invalid transition).
- Concurrency-sensitive code (rider reservation, offer accept, idempotency): a test that fires parallel requests (`Promise.all`) and asserts the invariant (exactly one winner, no double assignment).
- Bugs: every fix gets a regression test named `regression: <ERRORS.md id> <short>`.
- Frontend: component tests for non-trivial logic (countdown, reducers, map data transforms); Playwright e2e for the cross-role flows in TASKS.md.

## Forbidden
- `.skip`, `.only`, `.todo` committed; `it.fails` without an ERRORS.md id.
- Deleting, renaming-to-hide or loosening an assertion to make it pass. Increasing a timeout to hide slowness.
- Snapshot tests for business data (only allowed for small UI markup).
- Tests that depend on execution order, wall-clock time, network, or the dev database.
- Mocking the module under test, or mocking the database in repo/integration tests (use the real test DB).

## Evidence
When finishing a task, paste the test names that prove each acceptance criterion and the final summary line of `make check`.
