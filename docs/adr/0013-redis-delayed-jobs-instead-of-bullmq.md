# ADR-0013: Small Redis delayed-job scheduler instead of BullMQ

- Status: Accepted (supersedes the BullMQ part of ADR-0004) · Date: 2026-12-05 · Deciders: agent (human delegated decisions)

## Context
Dispatch needs three timers: start dispatch at `dispatch_at`, expire an offer after 20 s, retry an attempt after 15/60 s. Tests must check them without sleeping. BullMQ 6 (July 2026) changed its backend model, and its delays use wall-clock time inside Redis Lua, so a FixedClock can't control them.

## Options
| Option | Pros | Cons |
|---|---|---|
| BullMQ | Popular, dashboards | Can't use an injected clock; heavier; v6 migration risk; one more thing to learn |
| setTimeout in the worker | Trivial | Lost on restart (violates NFR-4) |
| **Redis ZSET scheduler (~120 lines): `de:jobs:due` (score = run time), lease-based claim via Lua, reaper for crashed workers, retries with backoff, dead list** | Durable, readable, clock-injectable, deterministic job ids double as dedupe keys | We own the code (kept small and tested) |

## Decision
`src/jobs/scheduler.ts` + `redis/lua/jobs-claim.lua` + `jobs-reap.lua`. Job ids: `dispatch-trigger:{orderId}`, `dispatch-attempt:{orderId}`, `offer-expiry:{offerId}`. Rescheduling the same id replaces it.

## Consequences
- Tests call `t.runJobs()` after moving the FixedClock (dispatch.test.ts), so a 20 s expiry test runs in milliseconds.
- At-least-once execution: handlers must be idempotent (the engine re-checks state before acting).
- No UI dashboard; job state is visible with `ZRANGE de:jobs:due 0 -1 WITHSCORES`.
