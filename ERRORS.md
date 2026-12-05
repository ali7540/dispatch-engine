# ERRORS

Every bug found or fixed goes here (use `/fix-bug`). Newest at the top. An empty file after many tasks is a red flag: bugs are normal; hiding them is not.

## Template
```
### E<NNN>: <short title>
- Date: YYYY-MM-DD · Task: T<NN> · Area: dispatch | orders | riders | auth | realtime | web | ml | copilot | infra | tests
- Symptom: what was observed (user-visible or test-visible)
- Exact error: (verbatim message / stack top / failing assertion)
- Reproduction: command or test + seed
- Hypotheses: 1) ... (confirmed/refuted by ...) 2) ...
- Root cause: the real reason (not the symptom)
- Fix: what changed (files), and why this fixes the cause
- Regression test: `<file> > regression: E<NNN> ...`
- Lesson: one line a future agent should remember
```

## Entries

### E006: Promised delivery times were too optimistic at peak hours
- Date: 2026-12-05 · Task: T19 · Area: dispatch
- Symptom: the first offline simulator runs showed ~52% of orders late against their promise in a *normal* evening, even with idle riders available.
- Exact error: none (wrong number). `normal` SMART seed 1: `latePct 56.45`.
- Reproduction: `npm run compare -w @de/simulator -- --scenarios normal --seeds 1` on the commit before the fix.
- Hypotheses: 1) demand too high, riders queueing (refuted: utilisation 49%, few unassignable); 2) promise uses a flat 5.5 m/s while the dispatcher's own speed table says 4.2 m/s at 19:00–22:00 (confirmed: drop legs ran ~30% longer than promised).
- Root cause: `computePromisedAt` ignored the hour-of-day speed that `speedFor()` already models.
- Fix: `computePromisedAt(readyAt, pickup, drop, speedMps)` takes the hour-aware speed; orders service passes `speedFor(istHourOf(readyAt))`. `istHourOf` moved into the domain (engine had its own copy). Late % dropped to ~17–20% in `normal`.
- Regression test: `pricing-geo-timing.test.ts > regression: E006 promise uses the hour-aware speed when given (dinner peak is slower)`.
- Lesson: when the system has a model of something (speed by hour), every estimate must use it; the simulator is good at catching inconsistent estimates.

### E005: Order timeline returned events in random order when timestamps were equal
- Date: 2026-12-05 · Task: T10/T11 · Area: orders, infra
- Symptom: `orders.test.ts > invariant: INV-4 every transition writes exactly one event row` failed on the first real run: right events, shuffled order.
- Exact error: `expected [ 'order.accepted', …(4) ] to deeply equal [ 'order.placed', …(4) ]`
- Hypotheses: 1) events share `created_at` (frozen test clock) and the uuidv7 tie-breaker's random bits decide order (confirmed: all 5 rows had the same timestamp) 2) events missing/duplicated (refuted: same set).
- Root cause: ordering by (created_at, id) is not a total insertion order; also possible in production when api and worker write in the same millisecond.
- Fix: migration 0003 adds `order_events.seq` (identity); `eventsFor` and the outbox relay order by `seq`.
- Regression test: `outbox.test.ts > regression: E005 timeline keeps insertion order when timestamps are identical` (timeline and published stream order).
- Lesson: never rely on timestamps (or v7 ids from several processes) for a total order; use a DB sequence.

### E004: pino `base: undefined` rejected under exactOptionalPropertyTypes; computed member access split by Prettier
- Date: 2026-12-05 · Task: T02/T06 · Area: infra, tests
- Symptom: first real `make check` on the human's Mac: `tsc` TS2769 in config/logger.ts; ESLint `no-unexpected-multiline` in auth.test.ts after `prettier --write`.
- Exact error: `Types of property 'base' are incompatible. Type 'undefined' is not assignable to type '{ [key: string]: any; } | null'` · `142:11 Unexpected newline between object and [ of property access`.
- Hypotheses: 1) strict optional props forbid explicit undefined (confirmed) 2) Prettier moved `[route.method](...)` to its own line (confirmed).
- Root cause: code written without running the type checker/formatter (no package access in the build session).
- Fix: `base: null` (pino's documented way to drop pid/hostname); RBAC test picks `agent.get`/`agent.post` explicitly instead of computed access.
- Regression test: `make lint` + `make typecheck` in CI.
- Lesson: run prettier → eslint → tsc before every commit; avoid computed method calls on chained builders.

### E003: Refresh token rotation recorded the wrong successor id
- Date: 2026-11-30 · Task: T06 · Area: auth
- Symptom: found in self-review. `consumeRefreshToken` set `replaced_by = newId`, but the new session row was created with a different freshly generated id, which broke the rotation chain.
- Exact error: none (silent data inconsistency).
- Hypotheses: 1) startSession always generated its own id (confirmed by reading the code).
- Root cause: id generation was duplicated in two places.
- Fix: `startSession(user, ua, familyId, refreshId)` accepts the id, and `refresh()` passes `newId` (modules/auth/service.ts).
- Regression test: covered by `auth.test.ts > refresh rotates token and old token reuse revokes family`. A direct `replaced_by` assertion is follow-up work for R1.
- Lesson: generate an id once and pass it down; never generate the "same" id twice.

### E002: Blocking XREADGROUP would freeze the shared Redis connection
- Date: 2026-11-30 · Task: T11 · Area: infra
- Symptom: found in review. Consumers used the app's shared ioredis client with `XREADGROUP BLOCK 1000`, which stalls every other command on that connection (rate limits, pings) for up to 1 s.
- Exact error: none yet (would show up as latency spikes).
- Hypotheses: 1) Redis blocking commands occupy the connection (confirmed by Redis docs semantics).
- Root cause: one connection shared between blocking and non-blocking commands.
- Fix: `startConsumer` uses `redis.duplicate()`, a dedicated connection per consumer, and closes it on stop (events/consumer.ts).
- Regression test: to add at R1, as a latency test of a parallel command during a blocked read.
- Lesson: every blocking Redis command (BLPOP, XREAD BLOCK, BullMQ workers) needs its own connection.

### E001: Express 5 treats `:batch` in `/rider/locations:batch` as a route parameter
- Date: 2026-11-30 · Task: T12 · Area: riders
- Symptom: the API doc's path `/rider/locations:batch` would have matched `/rider/locationsANYTHING` and captured `batch` as a param (path-to-regexp v8).
- Exact error: none (wrong routing).
- Hypotheses: 1) a colon starts a named parameter in Express paths (confirmed in the Express 5 routing rules).
- Root cause: Google-style `:verb` suffix copied into an Express path.
- Fix: renamed to `/rider/locations/batch` in code, API.md and TASKS.md.
- Regression test: `riders.test.ts > batch endpoint validates pings in time order and reports rejected indexes`.
- Lesson: no colons in Express route literals; use sub-paths.
