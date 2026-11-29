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
