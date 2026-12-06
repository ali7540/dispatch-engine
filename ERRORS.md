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

### E021: Copilot reported "budget exceeded" when Redis failed
- Date: 2026-12-06 · Task: R4 · Area: copilot
- Symptom: found in review R4: `enforceBudgets` wrapped the per-minute limiter in a bare `catch {}`, so any error (Redis loading, connection lost) became `429 COPILOT_BUDGET_EXCEEDED`. Ops would be told to wait instead of seeing an outage, and the 500 was never logged.
- Exact error: `copilot.test.ts > regression: E021 …` against the old code: `expected 429 to be 500`.
- Reproduction: make EVALSHA fail for the `copilot-min` bucket, then `POST /ops/copilot/chat`.
- Hypotheses: 1) catch-all mapping (confirmed by reading `copilot/service.ts`).
- Root cause: error swallowed and remapped without checking its type (coding-style: never swallow errors).
- Fix: only `AppError` with code `RATE_LIMITED` becomes `COPILOT_BUDGET_EXCEEDED`; anything else is rethrown (500, logged by the error middleware).
- Regression test: `copilot.test.ts > regression: E021 a Redis failure in the per-minute limiter is a 500, not "budget exceeded"`.
- Lesson: a `catch` that maps errors must check which error it caught.

### E020: Periodic worker jobs and the API alert relay ran once per instance (duplicate alerts with N instances)
- Date: 2026-12-06 · Task: T36 · Area: infra
- Symptom: none visible with one API and one worker; review findings R2 #8 (sweeper in every worker) and R3 #2 (alert relay in every API, emitting through the Redis adapter, so each alert reached ops N times).
- Exact error: against the old notifier: `expected [ 'one', 'one', 'two', 'two' ] to deeply equal [ 'one', 'two' ]` (two API instances, each alert twice). The worker side had no shared claim at all (read from `worker.ts`); its test covers the new guard.
- Reproduction: `analytics.test.ts > regression: E020 …` against the T35 notifier.
- Hypotheses: 1) per-process timers with no shared claim (confirmed by reading `worker.ts` and `notifier.ts`).
- Root cause: periodic work assumed a single instance.
- Fix: `redis/lock.ts runOncePerPeriod` (SET NX PX 0.9 × period on `de:lock:{job}`) wraps sweeper, reconciler and ml-refresh; the alert relay claims `de:alert-sent:{alertId}` with SET NX EX before emitting.
- Regression test: `jobs.test.ts > regression: E020 two workers ticking at the same time run the job once`, `analytics.test.ts > regression: E020 with two API instances each alert is emitted once`.
- Lesson: anything on a timer runs once per process; when it has side effects visible to users, claim it in Redis.

### E019: A failing delayed job overwrote a newer schedule of the same id
- Date: 2026-12-06 · Task: T36 · Area: dispatch (jobs)
- Symptom: review finding R2 #6: if `dispatch-trigger` failed while a prep-time change rescheduled it, the retry replaced the new run time and data with the old ones; the dead-letter path also deleted the newer job's data, which made the scheduler treat it as cancelled.
- Exact error: against the old scheduler: `expected 1796126401000 to be 1796126460000` (retry time instead of the rescheduled time) and, dead-list path, `expected [] to deeply equal [ 'new' ]` (newer job dropped).
- Reproduction: `jobs.test.ts > regression: E019 …` (handler reschedules the same id, then throws).
- Hypotheses: 1) the catch branch calls `schedule()` unconditionally (confirmed); 2) `ack` has the same race (refuted: it already compares the data it ran).
- Root cause: retry and dead-letter paths did not check whether the job had been replaced while running.
- Fix: new Lua `jobs-retry.lua` reschedules only if `de:jobs:data[id]` still equals the job we ran and the id is not due again (atomic); the dead-letter path now uses the same guarded `ack`.
- Regression test: `jobs.test.ts > regression: E019 a failing run does not overwrite a newer schedule of the same id` + dead-list test.
- Lesson: every write-back after running a job must compare with what was claimed; someone may have replaced it meanwhile.

### E018: Three endpoints documented in API.md since v1 were never implemented
- Date: 2026-12-06 · Task: T36 · Area: ops
- Symptom: the new generated authorization matrix compared the router table with API.md and failed: `GET /ops/riders`, `POST /ops/riders/:id/suspend` and `GET /ops/zones/:id/stats` answered 404. Suspension was also review R1 #1's plan ("suspension (T36 ops) calls setOffline").
- Exact error: `GET /ops/riders without a token: expected 404 to be 401`; route list diff of 3 entries.
- Reproduction: `authz-matrix.test.ts` against the T35 code.
- Hypotheses: 1) routes mounted under another path (refuted: router walk shows none); 2) never built because T27 scoped the ops UI to what it needed (confirmed: the map uses the socket snapshot, zone stats were only built as a copilot tool).
- Root cause: docs-first API with no test tying the doc to the router.
- Fix: implemented all three (`modules/ops/live-service.ts`; sweeper and suspension share `dispatch/rider-work.ts`; ops map snapshot and `/ops/riders` share `riders/live-query.ts`); the matrix test keeps router, matrix and API.md in sync.
- Regression test: `authz-matrix.test.ts > regression: E018 every route in the router is documented in docs/API.md, and every documented route exists` + `ops.test.ts > rider suspension (T36…)`, `live riders and zone stats (T36)`.
- Lesson: a documented endpoint without a test is a promise nobody checks; generate the check from the router.

### E017: Copilot zone-stats tool failed with "operator does not exist: timestamp with time zone >= interval"
- Date: 2026-12-06 · Task: T33 · Area: copilot
- Symptom: `get_zone_stats` threw on the eval world; found by the new integration test before commit.
- Exact error: `error: operator does not exist: timestamp with time zone >= interval` from `$1 - make_interval(mins => $2)`.
- Reproduction: `copilot.test.ts > eval world (AC5) > zone stats…`.
- Hypotheses: 1) Postgres infers an untyped `$1` in `$1 - make_interval(…)` as `interval` (interval − interval), not `timestamptz` (confirmed: explicit casts fix it). 2) driver sends Date as text without type (true, but that is normal for `pg`; the cast is the fix).
- Root cause: untyped bind parameters in arithmetic with intervals.
- Fix: `$1::timestamptz` / `$2::int` casts in `copilot/tools/zones.ts` and `orders.ts` (same pattern in `list_late_orders`).
- Regression test: `copilot.test.ts > eval world (AC5) > zone stats, rider summary, forecast and KPIs match the spec numbers` + AC6 scan (runs every tool).
- Lesson: cast bind parameters whenever they meet `interval` arithmetic or `make_interval`; Postgres guesses the wrong type.

### E016: DEMO-1 e2e failed once: rider's real GPS pings rejected as TELEPORT
- Date: 2026-12-06 · Task: T32 verification run · Area: web (rider app)
- Symptom: `e2e: DEMO-1` failed at "Arrived at restaurant": the server said the rider was 713 m away while the app showed 1 m. It had passed 4 runs before.
- Exact error: trace: `POST /rider/location` → 422 `{"code":"LOCATION_REJECTED","details":{"reason":"TELEPORT"}}` for every ping between 20:11:07 and 20:11:28; the first accepted ping had `speedMps: 0, accuracyM: 8` (the simulated-movement source).
- Reproduction: rider app in a dev build (simulate is the default source) → "Go online" → switch the source to Phone GPS within a moment.
- Hypotheses: 1) the simulator source sent one ping (800 m south of the target) before the switch, so real GPS 1.1 km away looked like > 120 km/h for ~30 s (confirmed from the request bodies in the trace). 2) validation bug (refuted: the server correctly rejected an implied jump of > 30 m/s).
- Root cause: the location source could only be chosen after going online, so the default source always ran first. Real riders switching source would also be rejected for ~30 s.
- Fix: the source selector is shown before going online (`features/rider/RiderHome.tsx`); the e2e specs choose GPS first. Server validation unchanged.
- Regression test: `e2e: DEMO-1 …` / `e2e: DEMO-2 …` now select the source before "Go online" (run 3× green).
- Lesson: anything that emits data (pings, events) must have its configuration settled before it starts emitting.

### E015: Rider kept seeing a task after ops reassigned the order
- Date: 2026-12-05 · Task: R3 review · Area: realtime
- Symptom: found in review: after `POST /ops/orders/:id/reassign` the previous rider's app kept the task until its 10 s poll.
- Exact error: none; `ops.test.ts > regression: E015 …` failed with "previous rider must hear that the task is gone".
- Reproduction: assign an order, reassign it as ops, feed the resulting `order.dispatching` event to the notifier.
- Hypotheses: 1) the notifier sends `rider:task-updated` only to `order.assignedRiderId`, which is NULL after a reassign (confirmed by the test). 2) the rider app ignores the event (refuted: it invalidates its tasks on any `rider:task-updated`).
- Root cause: the "who must be told" rule used only the order's current rider, never the one it was taken from.
- Fix: `realtime/notifier.ts` also notifies `payload.previousRiderId` (ops reassign) or `payload.riderId` (rider lost) when it differs from the current rider.
- Regression test: `ops.test.ts > regressions from R3 > regression: E015 after an ops reassign the previous rider gets rider:task-updated`.
- Lesson: when a state change removes someone from a resource, notify the removed party too, not only the new owner.

### E014: Rider offer countdown test failed now and then ("21s" instead of "20s")
- Date: 2026-12-05 · Task: T28 verification run (test from T26) · Area: tests
- Symptom: `rider.test.tsx > AC1` passed in several runs, then failed once in `make check`.
- Exact error: `Expected element to have text content: 20s Received: 21s` at `test/rider.test.tsx:49`.
- Reproduction: whenever the module-level fixture's two `Date.now()` calls fall in different milliseconds.
- Hypotheses: 1) `sentAt` and `expiresAt` were computed by separate `Date.now()` calls, so the offer could last 20 001 ms, which the countdown (ceil) shows as 21 s (confirmed by reading the fixture; the fake clock starts at `sentAt`). 2) Countdown rounding bug (refuted: ceil is intended, so an offer with 20.001 s left must not show 20 s).
- Root cause: test fixture depended on wall-clock time (forbidden by testing.md).
- Fix: fixed ISO instants in the fixture. Assertion unchanged.
- Regression test: `rider.test.tsx > offer card > AC1: the countdown reaches 0 and the card is replaced (regression: E014 fixed fixture times)`.
- Lesson: never build test fixtures from `Date.now()`; one fixed instant, everything else derived from it.

### E013: Ops order list returned `late: null` for undelivered orders
- Date: 2026-12-05 · Task: T27 · Area: ops
- Symptom: new `GET /ops/orders` returned `"late": null` instead of `false`; the `late=true` filter would have missed nothing but `late=false` would have matched nothing for open orders.
- Exact error: `ops.test.ts > lists orders…`: `- "late": false + "late": null`.
- Reproduction: any order with `promised_at` set and `delivered_at` NULL, before the promise passes.
- Hypotheses: 1) SQL three-valued logic: `delivered_at > promised_at` is NULL when not delivered, and `false OR NULL` is NULL (confirmed by reading the expression; the test passes after the fix).
- Root cause: boolean expression over a nullable column without a NULL guard.
- Fix: `modules/ops/repo.ts` wraps the late expression in `COALESCE(…, false)`. Found by the new integration test before the code was committed.
- Regression test: `ops.test.ts > ops orders (T27) > lists orders newest first with filters and a cursor` (asserts `late: false`) and `late filter: an order past its promise counts as late`.
- Lesson: any SQL boolean built from nullable comparisons needs COALESCE, or `= $param` filters silently match nothing.

### E012: A rider coming back after being swept offline with food in the bag restarted the shift as IDLE with 0 orders
- Date: 2026-12-05 · Task: T22 (DEMO-4 live run) · Area: riders
- Symptom: DEMO-4 live run: the worker's reconciler logged `state_drift: rebuilt rider live state from Postgres` for the same 77 riders on two consecutive passes in the first 2 minutes. All invariants still passed.
- Exact error: none thrown; `WARN state_drift … riderIds: [77 ids]` at 22:12:52 and 22:13:52.
- Reproduction: rider picks up an order, goes silent > 120 s (sweeper ends the shift but keeps the PICKED_UP order on them, by design), then starts a new shift. Live: an aborted sim run left 77 riders like this (12 AT_PICKUP + 65 PICKED_UP, checked in the dev DB), and the next run restarted their shifts.
- Hypotheses: 1) `setOnShift` writes `active_orders: 0, status: IDLE` without looking at Postgres (confirmed: the 77 drifted riders are exactly the 77 holding AT_PICKUP/PICKED_UP orders from the aborted run; regression test). 2) The reconciler compares the wrong fields (refuted: drift stopped once the rebuild and the riders' own state agreed).
- Root cause: shift start trusted a fresh Redis state instead of Postgres for active orders. Redis under-counted, so dispatch could offer such a rider up to `max_batch` more orders on top of the one in the bag (INV-2). The R2 reconciler repaired it within ~2 min, which is why nothing was violated.
- Fix: `riders/service.ts startShift` counts active orders in Postgres; the shift starts BUSY with that count (`live-state.ts setOnShift` takes `activeOrders`), and `riders.live_status` matches. API.md documents the BUSY response.
- Regression test: `delivery.test.ts > staleness sweeper (T17) > regression: E012 a rider swept offline with food in the bag restarts the shift BUSY with the right active_orders`.
- Lesson: same family as E009: anything that (re)starts a session must rebuild derived Redis state from Postgres, not from defaults. The reconciler is a safety net, not the fix.

### E011: Flaky "concurrent accept and cancel" test depended on request timing
- Date: 2026-12-05 · Task: T23 (verification run) · Area: tests
- Symptom: `make check` passed once, then failed on the next run with both requests returning 200.
- Exact error: `orders.test.ts > restaurant lifecycle (T10) > concurrent accept and cancel → exactly one wins, version increments once`: `AssertionError: expected [ 200, 200 ] to deeply equal [ 200, 409 ]`.
- Reproduction: run `orders.test.ts` repeatedly; fails when the accept request commits before the cancel request loads the order.
- Hypotheses: 1) the test is timing-dependent: the canceller was **ops**, and `CANCEL_RULES` (DISPATCH_ENGINE §2.1) let ops cancel an ACCEPTED order, so if the two requests run one after the other both are valid (confirmed from `domain/order-state.ts`). 2) the conditional update (`WHERE status AND version`) lets two writers through (refuted: `updateOrderIf` checks both and returns null → 409 on a stale version; INV-4 tests pass).
- Root cause: the test asserted mutual exclusion between two actions that are not mutually exclusive when they run in sequence. Production code is correct.
- Fix: the canceller is now the **customer**, who may cancel only from PLACED, so accept and cancel exclude each other in every ordering (version check when they overlap, state check when they don't). The assertion (`[200, 409]`, version 2) is unchanged. 8/8 repeated runs pass.
- Regression test: `orders.test.ts > restaurant lifecycle (T10) > regression: E011 concurrent accept and cancel → exactly one wins, version increments once`.
- Lesson: a concurrency test must pick actions that conflict in every interleaving, or it is really testing scheduler timing.

### E010: Web AC3 test saw `localStorage` as undefined under Node 26
- Date: 2026-12-05 · Task: T23 · Area: tests
- Symptom: first `make check` with the web app: 12/13 web tests passed; the AC3 "token stays out of web storage" test crashed. Node printed `ExperimentalWarning: localStorage is not available because --localstorage-file was not provided`.
- Exact error: `TypeError: Cannot read properties of undefined (reading 'length')` at `test/auth.test.tsx:22` (`localStorage.length`).
- Reproduction: `cd apps/web && npx vitest run test/auth.test.tsx` on Node 26.14.
- Hypotheses: 1) Node ≥ 25 ships a built-in Web Storage global (an accessor on `globalThis` that returns undefined without `--localstorage-file`), and Vitest's jsdom environment does not overwrite globals that already exist (confirmed: `node -e "Object.getOwnPropertyDescriptor(globalThis,'localStorage')"` shows a getter; with `--no-experimental-webstorage` the key is gone). 2) The auth code clears storage (refuted: the code never touches web storage).
- Root cause: Node's own `localStorage` shadowed jsdom's, so the test environment did not behave like a browser.
- Fix: `apps/web/vite.config.ts` runs test workers with `execArgv: ['--no-experimental-webstorage']`, so jsdom provides `localStorage`/`sessionStorage`. The AC3 assertion is unchanged.
- Regression test: `apps/web/test/auth.test.tsx > session storage (AC3) > regression: E010 web storage globals are jsdom's Storage, not Node 26's built-in`.
- Lesson: on new Node majors, check for built-in browser-like globals (fetch, WebSocket, localStorage) that can shadow jsdom's in tests.

### E009: Riders starting a new shift were swept offline within seconds (stale GPS from the previous shift)
- Date: 2026-12-05 · Task: T22 · Area: riders
- Symptom: second live run (`make sim RIDERS=200`, 25 min): `ping 409 RIDER_UNAVAILABLE` 69,760 times, 0 accepted pings, 0 offers, 0 deliveries. Invariants still passed. Also `fetch failed` 8,948 times.
- Exact error: `{"error":{"code":"RIDER_UNAVAILABLE","message":"Start a shift before sharing location"}}` on `POST /rider/location`.
- Reproduction: rider with a shift that ended > 2 min ago starts a new shift; run the sweeper before the first new ping lands.
- Hypotheses: 1) `setOnShift` keeps `last_ping_at`/`lat`/`lng` from the previous shift, and the sweeper only falls back to the shift start when `last_ping_at` is missing — so a new shift looks 25 min silent and is ended at the next sweep (≤ 10 s) (confirmed in code; regression test); 2) the first run never showed it because those riders had never had a shift (confirmed: run 1 had 26,800 accepted pings). For the `fetch failed` errors: 3) 500 agents firing at once exceed macOS's default 256 open files per process (likely; the errors were concentrated in the 300 restaurant agents); 4) Node's 5 s keep-alive timeout racing client socket reuse (possible contributor).
- Root cause: live rider state was not reset between shifts, and the sweeper measured silence from a stale timestamp. Real-world effect: any rider coming back for a second shift would be logged out within seconds.
- Fix: `setOnShift` deletes the old position fields (a new shift has no position until its first fresh ping, INV-6); the sweeper measures silence from `max(last ping, shift start)`. API server keep-alive raised to 65 s. Live driver: at most 64 requests in flight, one retry on network errors with the cause code in the error key, restarts the shift if the server ended it, drop points clamped to the service area (removes the 21 `OUT_OF_SERVICE_AREA` order errors).
- Regression test: `delivery.test.ts > staleness sweeper (T17) > regression: E009 a new shift is not swept because of the previous shift's old GPS`.
- Lesson: state that outlives a session (Redis hashes) must be explicitly reset at session start; test a second session, not only the first.

### E008: First live run delivered nothing and reported 4,897 unexplained API errors
- Date: 2026-12-05 · Task: T22 · Area: tests (simulator)
- Symptom: `make sim RIDERS=200 MINUTES=10`: invariants all passed, but 17 orders, 0 delivered, `apiErrors: 4897`.
- Exact error: no breakdown was recorded (the driver only counted errors).
- Hypotheses: 1) 10 minutes is shorter than one order's life (prep 8–24 min + SMART dispatch ~12 min before ready + riding) — confirmed by arithmetic; 2) only 17 orders because the time-of-day demand curve scales 600/h down to ~150/h at 16:30 — confirmed; 3) riders at a pickup pinged every second and could send two pings with the same timestamp in one tick (server rejects OUT_OF_ORDER, rate limit 3 per 3 s) — confirmed in code, share of the 4,897 unknown; 4) the API restarting mid-run (watch mode reload after an edit) made every call fail for a few seconds — likely contributor.
- Root cause: driver design errors (demo length vs order lifetime, demand curve in a wall-clock demo, ping pacing) plus no error diagnostics.
- Fix: flat order rate; `--prep 5-10` and `--minutes 25` defaults; at most one ping per second with increasing timestamps; picked-up retried every 10 s instead of every second; every failure recorded by kind (`Errors by kind:` in the output).
- Regression test: none automated (needs a running stack); verified by the next live run's error breakdown.
- Lesson: a test driver must explain its own failures; count errors by kind from day one.

### E007: API crashed at startup with "node:crypto does not provide an export named 'argon2'"
- Date: 2026-12-05 · Task: T22 · Area: infra
- Symptom: `make dev-api` exited immediately in a new terminal; `make sim` then failed with ECONNREFUSED on port 3000.
- Exact error: `SyntaxError: The requested module 'node:crypto' does not provide an export named 'argon2'` (Node v24.4.0).
- Reproduction: start the API with Node < 24.7.
- Hypotheses: 1) wrong Node in that shell (confirmed: v24.4.0; `make check` had passed in a shell with a newer Node via nvm).
- Root cause: `crypto.argon2` exists only from Node 24.7; the named ESM import fails during module linking, before any version check could run. The root `engines` field only warns.
- Fix: `lib/password.ts` imports `node:crypto` as a namespace and throws a clear "needs Node >= 24.7, run nvm install && nvm use" error. Human: `nvm alias default 26`.
- Regression test: none automated (the test runner itself runs on a supported Node); the message is checked by starting the API on an old Node.
- Lesson: for features newer than the oldest Node someone might use, feature-detect at runtime with a readable message instead of a named import.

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
