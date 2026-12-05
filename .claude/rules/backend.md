---
paths:
  - "apps/server/**"
  - "packages/shared/**"
  - "apps/simulator/**"
---

# Backend rules (Express server, worker, shared contracts, simulator)

## Layering
- `routes.ts` → parse with Zod schema from `packages/shared` → call `service` → `res.json(...)`. No SQL, Redis or business rules in routes.
- `service.ts` → business logic, authorization by ownership, transactions (`db.transaction().execute(async trx => ...)`), outbox writes.
- `repo.ts` → plain parameterised SQL via `pg`; every function takes a `Queryable` (pool or transaction client) as the first argument so services control transactions. Map snake_case rows → camelCase objects in the repo.
- `src/domain/**` → pure functions (state machines, scoring, geo math, batching rules). Imported by services; never imports from modules, db or redis.
- Dependency injection: `buildApp(deps: AppDeps)` and `buildWorker(deps: WorkerDeps)` receive `db, redis, queues, clock, rng, ml, llm, logger, settings`. No module-level singletons except the logger.

## HTTP conventions
- Base path `/api/v1`. JSON only. camelCase in JSON, snake_case in DB; map in repos.
- Error envelope and codes exactly as `docs/API.md`. Add new codes to `packages/shared/src/errors.ts` **and** API.md in the same commit.
- Pagination: cursor-based (`?cursor=&limit=`, max 100). Never unbounded lists.
- Express 5: async handlers may throw; the central error middleware maps `AppError` → envelope and unknown errors → 500 `INTERNAL` (logged with request id).
- Every response carries `x-request-id`; propagate it into logs, outbox events and job data.

## Data & transactions
- Migrations are forward-only SQL files `apps/server/src/db/migrations/NNNN_name.sql` (+ `down` section for local dev only). Never edit a migration that has been committed; add a new one.
- Every migration updates `docs/DB_SCHEMA.md` in the same commit (table, columns, indexes and "query served").
- Use `SELECT ... FOR UPDATE` or conditional `UPDATE ... WHERE status = $expected RETURNING *` for state transitions. Zero rows updated = conflict → `409 INVALID_TRANSITION` or retry per DISPATCH_ENGINE.md.
- Outbox: insert into `order_events` in the same transaction as the state change. The relay publishes to Redis Streams after commit. Consumers must be **idempotent** (dedupe by `event_id`).

## Redis
- All keys built by functions in `src/redis/keys.ts` (prefix `de:`). No inline key strings.
- Multi-step atomic operations (reserve rider, accept offer) are Lua scripts in `src/redis/lua/*.lua`, loaded via `defineCommand`, each with an integration test.
- Every key that is not a permanent index has a TTL.

## Jobs & streams
- Delayed jobs use `src/jobs/scheduler.ts` (ADR-0013): `dispatch-trigger`, `dispatch-attempt`, `offer-expiry`. Deterministic job ids (e.g. `offer-expiry:{offerId}`) so rescheduling replaces instead of duplicating. Handlers must be idempotent (re-check state first).
- Stream consumers use consumer groups, `XACK` only after successful processing, a retry count, and move a message to `de:stream:dlq` after 5 failures.
- Workers must shut down gracefully (SIGTERM → stop taking jobs → finish in-flight → close connections).

## Observability
- `/healthz` (process up) and `/readyz` (db + redis reachable). Prometheus metrics at `/metrics` (prom-client), protected by `METRICS_TOKEN` outside dev.
- Required metrics: http latency histogram by route, dispatch decision latency, candidates evaluated, offers sent/accepted/expired, location pings ingested, stream lag, job failures, ML/LLM call latency + fallback count.
