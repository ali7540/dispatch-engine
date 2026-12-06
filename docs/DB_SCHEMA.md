# Database schema

PostgreSQL 17 + PostGIS 3.5. Extensions: `postgis`, `citext`, `pgcrypto`. All ids are `uuid` (UUID v7, generated in app) unless noted. Timestamps are `timestamptz`. Every migration that changes the schema updates this file in the same commit.

## 1. Roles & permissions
| Role | Used by | Grants |
|---|---|---|
| `dispatch_owner` | migrations only (`DATABASE_URL_MIGRATE`) | owns schema, DDL |
| `dispatch_app` | api + worker (`DATABASE_URL`) | `SELECT, INSERT, UPDATE, DELETE` on all tables; `USAGE` on sequences; **no DDL** |
| `dispatch_copilot_ro` | copilot tools (`DATABASE_URL_COPILOT_RO`) | `SELECT` on `copilot_*` views only; no table access. `default_transaction_read_only = on`, `statement_timeout = 2s` |
| `dispatch_test` DB | tests | same roles recreated by `make test-db-reset` |

Roles are **created** (with passwords from `DB_APP_PASSWORD` / `DB_COPILOT_RO_PASSWORD`) by `infra/postgres/init/01-roles.sh`, run by the Postgres container on first start and by `make test-db-reset` for the test DB. Passwords never appear in migrations. Migrations only `GRANT`/`REVOKE`.

Integration test `copilot ro pool cannot write` asserts an INSERT and a SELECT on a base table both fail through the copilot pool.

## 2. Enums
```sql
user_role:      customer | restaurant | rider | ops
order_status:   PLACED | ACCEPTED | REJECTED | DISPATCHING | UNASSIGNABLE | ASSIGNED | AT_PICKUP | PICKED_UP | DELIVERED | CANCELLED
offer_status:   PENDING | ACCEPTED | DECLINED | EXPIRED | CANCELLED
rider_account:  ACTIVE | SUSPENDED
rider_live:     OFFLINE | IDLE | RESERVED | BUSY          -- mirror of Redis state
vehicle_type:   BIKE | SCOOTER_EV | BICYCLE
dispatch_strategy: NEAREST | SMART
```

## 3. Tables

### users
| Column | Type | Notes |
|---|---|---|
| id | uuid PK | |
| email | citext UNIQUE NOT NULL | |
| password_hash | text NOT NULL | argon2id |
| role | user_role NOT NULL | |
| name | text NOT NULL | |
| phone | text NULL | never returned to other users |
| created_at | timestamptz NOT NULL default now() | |
| disabled_at | timestamptz NULL | |

### refresh_tokens
| Column | Type | Notes |
|---|---|---|
| id | uuid PK | |
| user_id | uuid FK users ON DELETE CASCADE | |
| family_id | uuid NOT NULL | one login session |
| token_hash | bytea UNIQUE NOT NULL | SHA-256 of token |
| expires_at | timestamptz NOT NULL | 30 days |
| revoked_at | timestamptz NULL | |
| replaced_by | uuid NULL | rotation chain |
| created_at | timestamptz NOT NULL | |
| user_agent | text NULL | truncated 200 |
Indexes: `UNIQUE(token_hash)` → refresh lookup; `(family_id)` → revoke family on reuse.

### zones
| id uuid PK | name text UNIQUE | boundary geography(Polygon,4326) NOT NULL | created_at |
Indexes: `GIST(boundary)` → "which zone contains point" (`ST_Covers`).

### restaurants
| Column | Type | Notes |
|---|---|---|
| id | uuid PK | |
| owner_user_id | uuid UNIQUE FK users | one restaurant per owner account |
| name | text NOT NULL | untrusted text (copilot) |
| location | geography(Point,4326) NOT NULL | |
| zone_id | uuid FK zones NOT NULL | computed at insert |
| address_text | text NOT NULL | |
| is_open | boolean NOT NULL default true | |
| default_prep_sec | int NOT NULL CHECK 300..3600 | |
| avg_prep_sec | int NULL | rolling, analytics job |
| created_at | timestamptz | |
Indexes: `GIST(location)` → `GET /restaurants?lat&lng` (`ST_DWithin` + KNN `<->`); `(zone_id)`.

### menu_items
| id uuid PK | restaurant_id uuid FK | name text | price_paise int CHECK > 0 | is_available bool | created_at |
Indexes: `(restaurant_id)` → menu fetch.

### riders
| Column | Type | Notes |
|---|---|---|
| id | uuid PK FK users(id) | rider id = user id |
| vehicle | vehicle_type NOT NULL | |
| account_status | rider_account NOT NULL default ACTIVE | |
| live_status | rider_live NOT NULL default OFFLINE | mirror, updated on transitions |
| max_batch | smallint NOT NULL default 2 CHECK 1..3 | |
| home_zone_id | uuid FK zones | |
| last_location | geography(Point) NULL | updated by history sampler |
| last_ping_at | timestamptz NULL | |
| acceptance_rate_7d | real NULL | analytics job |
| is_simulated | boolean NOT NULL default false | simulator riders |
| created_at | timestamptz | |
Indexes: `(live_status)` → rebuild/drift check; `GIST(last_location)`.

### rider_shifts
| id uuid PK | rider_id FK | started_at | ended_at NULL | online_sec int NULL | busy_sec int NULL |
Indexes: `UNIQUE(rider_id) WHERE ended_at IS NULL` → max one open shift; `(rider_id, started_at DESC)` → earnings.

### orders
| Column | Type | Notes |
|---|---|---|
| id | uuid PK | |
| customer_id | uuid FK users | |
| restaurant_id | uuid FK restaurants | |
| status | order_status NOT NULL | |
| version | int NOT NULL default 1 | +1 on each transition (optimistic concurrency) |
| items_total_paise | int NOT NULL | |
| delivery_fee_paise | int NOT NULL | |
| rider_payout_paise | int NOT NULL | |
| pickup_location | geography(Point) NOT NULL | copy of restaurant location |
| pickup_zone_id | uuid FK zones NOT NULL | |
| drop_location | geography(Point) NOT NULL | PII |
| drop_zone_id | uuid FK zones NOT NULL | |
| drop_address_text | text NOT NULL | PII |
| note | text NULL CHECK length ≤ 200 | untrusted |
| prep_sec | int NULL | |
| ready_at_estimate | timestamptz NULL | |
| food_ready_at | timestamptz NULL | |
| dispatch_at | timestamptz NULL | |
| promised_at | timestamptz NULL | |
| dispatch_attempts | smallint NOT NULL default 0 | |
| auto_retries | smallint NOT NULL default 0 | |
| excluded_rider_ids | uuid[] NOT NULL default '{}' | declined/expired riders |
| assigned_rider_id | uuid NULL FK riders | |
| batch_id | uuid NULL | shared by batched orders |
| placed_at, accepted_at, dispatching_at, assigned_at, at_pickup_at, picked_up_at, delivered_at, cancelled_at | timestamptz NULL | |
| cancel_reason | text NULL | untrusted |
| updated_at | timestamptz NOT NULL | |
Indexes:
- `(customer_id, placed_at DESC)` → `GET /orders` (customer history)
- `(restaurant_id, status, placed_at DESC)` → restaurant queue
- `(assigned_rider_id) WHERE status IN ('ASSIGNED','AT_PICKUP','PICKED_UP')` → rider tasks, staleness re-dispatch, batching lookup
- `(status, pickup_zone_id)` → ops filters, zone stats
- `(placed_at)` BRIN → analytics time ranges
- `(status) WHERE status = 'UNASSIGNABLE'` → alerts / auto-retry

### order_items
| id uuid PK | order_id FK ON DELETE CASCADE | menu_item_id FK | name_snapshot text | unit_price_paise int | quantity smallint CHECK 1..20 |
Indexes: `(order_id)`.

### offers
| Column | Type | Notes |
|---|---|---|
| id | uuid PK | |
| order_id | uuid FK orders | |
| rider_id | uuid FK riders | |
| decision_id | uuid FK dispatch_decisions | |
| attempt_no | smallint NOT NULL | |
| status | offer_status NOT NULL | |
| is_batch | boolean NOT NULL default false | |
| payout_paise | int NOT NULL | |
| sent_at | timestamptz NOT NULL | |
| expires_at | timestamptz NOT NULL | |
| responded_at | timestamptz NULL | |
| decline_reason | text NULL | |
Indexes:
- `UNIQUE(order_id) WHERE status = 'PENDING'` → **INV-1**
- `UNIQUE(rider_id) WHERE status = 'PENDING'` → **INV-2** (DB backstop to the Lua reservation)
- `(rider_id, sent_at DESC)` → acceptance rate, rider detail
- `(order_id, attempt_no)` → order detail

### dispatch_decisions
| Column | Type | Notes |
|---|---|---|
| id | uuid PK | |
| order_id | uuid FK | |
| attempt_no | smallint | |
| strategy | dispatch_strategy | |
| config_version | int | FK-ish to dispatch_config.version |
| decided_at | timestamptz | |
| latency_ms | real | |
| radius_m | int | |
| candidates_considered | int | |
| chosen_rider_id | uuid NULL | NULL when no candidate |
| outcome | text | `OFFERED | NO_CANDIDATES | RESERVATION_FAILED` |
| weights | jsonb | snapshot |
| model_versions | jsonb | `{eta:"heuristic"|"eta-gbm@v3", acceptance:"heuristic"}` |
| candidates | jsonb | top 10 breakdown (DISPATCH_ENGINE §5.3) |
Indexes: `(order_id, attempt_no)` → order detail/copilot; `(decided_at)` BRIN → latency analytics.

### order_events (transactional outbox + timeline)
| Column | Type | Notes |
|---|---|---|
| id | uuid PK | event id (dedupe key for consumers) |
| aggregate_type | text | `order | offer | rider` |
| aggregate_id | uuid | |
| type | text | e.g. `order.accepted`, `offer.expired` (list in `packages/shared/src/events.ts`) |
| payload | jsonb | |
| actor_user_id | uuid NULL | NULL = system |
| request_id | text NULL | |
| created_at | timestamptz | |
| published_at | timestamptz NULL | set by relay |
| seq | bigint identity | insertion order (0003); used for all ordering |
Indexes: `(seq) WHERE published_at IS NULL` → relay polling; `(aggregate_id, seq)` → order timeline.

### rider_location_history
| id bigserial PK | rider_id uuid | location geography(Point) | recorded_at timestamptz | speed_mps real NULL | accuracy_m real |
Indexes: `(rider_id, recorded_at DESC)` → rider trail, ML speed features; `BRIN(recorded_at)` → training export. (Stretch: monthly partitions.)

### idempotency_keys
| user_id uuid | key uuid | route text | request_hash bytea | status_code smallint NULL | response_body jsonb NULL | created_at | expires_at |
PK `(user_id, key)`. `status_code NULL` = in progress (concurrent duplicate → 409 CONFLICT "request in progress"). Index `(expires_at)` → cleanup job.

### audit_log
| id uuid PK | actor_user_id uuid | action text | target_type text | target_id uuid | reason text | details jsonb | created_at |
Indexes: `(created_at DESC)`; `(target_type, target_id)`.

### alerts
| id uuid PK | type text | severity text (`info|warn|critical`) | order_id NULL | rider_id NULL | zone_id NULL | message text | created_at | resolved_at NULL |
Indexes: `(resolved_at, created_at DESC)`.

### dispatch_config
| version int PK (serial) | strategy dispatch_strategy | weights jsonb | reason text | updated_by uuid | updated_at |
Current config = max(version). Read cached 10 s in worker.

### demand_forecasts
| zone_id uuid | bucket_start timestamptz | model_version text | predicted_orders real | created_at |
PK `(zone_id, bucket_start, model_version)`. Query: latest forecast per zone for next 60 min.

### eta_predictions
| id uuid PK | order_id uuid | rider_id uuid | leg text (`PICKUP`) | predicted_sec int | model_version text | actual_sec int NULL | created_at |
Filled `actual_sec` when AT_PICKUP. Index `(model_version, created_at)` → online MAE.

### copilot_conversations / copilot_messages
`copilot_conversations(id, user_id FK, created_at)`, index `(user_id, created_at DESC)`.
`copilot_messages(id, conversation_id FK, role text (user|assistant|tool), content text, tool_calls jsonb NULL, input_tokens int, output_tokens int, latency_ms int, created_at)`, index `(conversation_id, created_at)`.
`copilot_usage_daily(user_id, day date, requests int, tokens int)` PK `(user_id, day)`.

### sim_runs
| id uuid PK | mode text (`live|offline`) | scenario text | strategy dispatch_strategy | seed int | config jsonb | metrics jsonb | started_at | finished_at |

## 4. Copilot views (read-only role)
`copilot_orders` (no drop_location, no address, no customer email/phone; customer first name only), `copilot_dispatch_decisions`, `copilot_offers`, `copilot_zone_stats_15m`, `copilot_late_orders`, `copilot_rider_summary` (id, first name, status, today's counts), `copilot_demand_forecast`.

## 5. Redis key schema (prefix `de:`; builders in `src/redis/keys.ts`)
| Key | Type | TTL | Purpose |
|---|---|---|---|
| `de:geo:riders` | GEO (zset) | none (members removed on OFFLINE) | candidate search, viewport |
| `de:rider:{id}` | hash | 1 h sliding | live rider state (DISPATCH_ENGINE §2.3) |
| `de:rider:{id}:reservation` | string offerId | offer TTL + 5 s | atomic reservation guard |
| `de:stream:orders`, `de:stream:offers`, `de:stream:riders` | stream | MAXLEN ~100k | domain events from outbox |
| `de:stream:locations` | stream | MAXLEN ~200k | accepted pings |
| `de:stream:dlq` | stream | MAXLEN ~10k | failed messages |
| `de:rl:{bucket}:{userId}` | zset/string | window | rate limiting |
| `de:dispatch:ranked:{orderId}` | string (json) | 30 s | cached ranked candidates |
| `de:processed:{consumer}:{eventId}` | string | 24 h | consumer idempotency |
| `de:jobs:due` / `de:jobs:processing` | zset | none | delayed jobs by run time / claimed with lease (ADR-0013) |
| `de:jobs:data` | hash | none | job id → {name, data, attempts} |
| `de:jobs:dead` | list | none | jobs that failed 5 times |
| `de:rider:{id}` field `idle_since` | hash field | — | ms when the rider last became free (fairness term) |
| `de:lock:{job}` | string | 0.9 × the job's period | one run per period of `sweeper` / `reconciler` / `ml-refresh` across worker instances (T36) |
| `de:alert-sent:{alertId}` | string | 1 h | the first API instance to claim an alert emits `ops:alert` (no duplicates with N instances, T36) |
| `de:socket.io*` | adapter | managed | Socket.IO Redis adapter pub/sub |

### Migration 0004 — analytics indexes (T28)
| Index | Query served |
|---|---|
| `orders (placed_at DESC, id DESC)` | `GET /ops/orders` newest first + cursor; analytics KPIs and time series over a time window |
| `orders (pickup_zone_id, placed_at DESC)` | analytics and order list filtered by zone |
| `order_events (aggregate_id) WHERE type = 'order.unassignable'` | "orders that ever hit UNASSIGNABLE" KPI |
| `offers (sent_at)` | acceptance-rate time series |
| `alerts (created_at DESC, id DESC)` | `GET /ops/alerts` and the API's live alert relay |

### Migration 0005 — online ETA (T31)
`eta_predictions` gains `distance_m` (rider→restaurant straight-line metres from the decision record), `baseline_sec` (heuristic for the same leg) and `arrived_at` (set with `actual_sec` at AT_PICKUP). One row per accepted, non-batched offer.
| Index | Query served |
|---|---|
| `(rider_id, arrived_at DESC) WHERE actual_sec IS NOT NULL` | `rider_speed_7d` feature at dispatch time |
| `(arrived_at) WHERE actual_sec IS NOT NULL` | `city_speed_60m` feature; online accuracy (`/ops/analytics/eta-accuracy`) |
| `(order_id, rider_id) WHERE actual_sec IS NULL` | filling the actual at AT_PICKUP |

### Migration 0006 — copilot (T33)
Views (owner rights; `dispatch_copilot_ro` has SELECT on these only): `copilot_zones`, `copilot_riders` (id, first name, live/account status, last ping, zone from last sampled position, on_shift), `copilot_orders` (no drop point/address, customer first name only, note/reason truncated to 200, `ever_unassignable`), `copilot_offers`, `copilot_dispatch_decisions`, `copilot_pickup_etas`, `copilot_demand_forecast`.
Tables (app pool only): `copilot_conversations (id, user_id, created_at)`, `copilot_messages (conversation_id, role, content, tool_calls, suggested_actions, prompt_version, model, outcome, input/output tokens, latency_ms, created_at)`; indexes `(user_id, created_at DESC)`, `(conversation_id, created_at)`, `(created_at)`.

## Change log
| Date | Migration | Change |
|---|---|---|
| 2026-11-30 | — | Initial design |
| 2026-11-30 | 0001_init | All tables, enums and indexes from §3 (copilot views come later, in T33) |
| 2026-12-05 | 0003_event_sequence | `order_events.seq` identity column; timeline + relay ordered by seq (E005) |
| 2026-11-30 | 0002_grants | dispatch_app DML grants + default privileges; roles created by infra/postgres/init/01-roles.sh |
| 2026-12-05 | 0004_analytics_indexes | Analytics + ops order-list indexes (T27/T28) |
| 2026-12-06 | — | T36: Redis keys `de:lock:{job}`, `de:alert-sent:{alertId}`; event type `rider.suspended`; audit action `SUSPEND_RIDER` |
| 2026-12-06 | 0005_eta_online | eta_predictions: distance_m, baseline_sec, arrived_at + indexes (T31) |
| 2026-12-06 | 0006_copilot | copilot_* read-only views + grants, copilot_conversations/messages (T33) |
