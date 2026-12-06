# Architecture

Related: `DISPATCH_ENGINE.md` (algorithm), `API.md`, `DB_SCHEMA.md`, ADRs in `adr/`.

## 1. Components

```mermaid
flowchart LR
  subgraph Browser["Browser (apps/web)"]
    C[Customer]:::ui
    R[Restaurant panel]:::ui
    D[Rider app]:::ui
    O[Ops dashboard + Copilot]:::ui
  end
  SIM[Simulator\napps/simulator]:::tool

  subgraph Server["apps/server (same codebase)"]
    API[API process\nExpress 5 + Socket.IO]
    WK[Worker process\ndelayed jobs + stream consumers\n+ dispatch engine]
  end

  PG[(PostgreSQL 17\n+ PostGIS)]
  RD[(Redis\nGEO · hashes · Streams\ndelayed jobs · Socket.IO adapter\nrate limits)]
  ML[ML service\nFastAPI\nETA · demand]
  LLM[[LLM API\nOpenAI-compatible\nGemini default]]
  OSM[[OSM tile server]]

  C & R & D & O -->|HTTPS REST| API
  C & R & D & O <-->|WebSocket| API
  SIM -->|REST + sockets| API
  O -->|tiles| OSM
  API --> PG
  API --> RD
  WK --> PG
  WK --> RD
  WK -->|HTTP 150ms timeout| ML
  API -->|copilot only| LLM
  API -->|read-only pool| PG
  classDef ui fill:#eef,stroke:#88a
  classDef tool fill:#efe,stroke:#8a8
```

| Component | Responsibility | Scales by |
|---|---|---|
| API process | REST, auth, validation, location ingest, Socket.IO gateway, copilot | Stateless; N replicas behind LB, Socket.IO Redis adapter |
| Worker process | Outbox relay, stream consumers, dispatch trigger, offers, expiry, sweeper, analytics rollups | N replicas; job leases (ADR-0013) + consumer groups share work; periodic jobs claim each period in Redis (T36) |
| PostgreSQL/PostGIS | Source of truth: users, restaurants, orders, offers, decisions, events, history | Vertical + read replica; partition location history (stretch) |
| Redis | Live rider state (GEO + hash), streams, queues, rate limits, socket pub/sub | Single node in demo; shard by city key prefix in design |
| ML service | Stateless inference; models loaded at boot; training scripts offline | Replicas |
| Simulator | Synthetic world; live mode (drives APIs) and offline compare mode (in-process) | One process per run |

## 2. Key data flows

### 2.1 Order → dispatch → delivery
```mermaid
sequenceDiagram
  autonumber
  participant Cu as Customer
  participant A as API
  participant P as Postgres
  participant Rs as Redis Streams
  participant W as Worker
  participant Re as Restaurant
  participant Ri as Rider
  Cu->>A: POST /orders (Idempotency-Key)
  A->>P: tx: insert order PLACED + outbox(order.placed)
  A-->>Cu: 201 order
  W->>P: outbox relay reads unpublished
  W->>Rs: XADD de:stream:orders
  Rs-->>A: consumer → socket restaurant:new-order
  Re->>A: POST /orders/:id/accept {prepMinutes}
  A->>P: tx: PLACED→ACCEPTED, ready_at_estimate, dispatch_at + outbox
  W->>W: delayed job dispatch-trigger at dispatch_at (ADR-0013)
  W->>P: ACCEPTED→DISPATCHING
  W->>Rs: GEOSEARCH candidates (radius ladder)
  W->>W: score (domain, pure) + ML ETA (fallback heuristic)
  W->>Rs: EVAL reserve-rider.lua (atomic)
  W->>P: tx: insert offer PENDING + dispatch_decision + outbox
  W-->>Ri: socket rider:offer (TTL 20s) + delayed job offer-expiry
  Ri->>A: POST /rider/offers/:id/accept (Idempotency-Key)
  A->>P: tx: offer PENDING→ACCEPTED, order DISPATCHING→ASSIGNED + outbox
  A->>Rs: rider hash RESERVED→BUSY
  A-->>Cu: socket order:status ASSIGNED (+ rider location stream)
  Ri->>A: arrived-pickup / picked-up (geofence + food ready) / delivered
```

### 2.2 Location ingest → map
```mermaid
flowchart LR
  Ri[Rider app / simulator] -->|POST /rider/location ≤1/s| A[API]
  A -->|validate: bbox, accuracy, age, speed| V{ok?}
  V -- no --> X[422 LOCATION_REJECTED + metric]
  V -- yes --> M[MULTI: GEOADD de:geo:riders · HSET de:rider:id · XADD de:stream:locations MAXLEN~]
  M --> C1[consumer: history sampler → rider_location_history every ≥30s]
  M --> C2[consumer: customer tracking → room order:id while ASSIGNED..PICKED_UP]
  M --> C3[ops snapshot ticker 1/s → GEOSEARCH viewport → room ops:viewport:hash]
```

### 2.3 Offer expiry / failure handling
```mermaid
stateDiagram-v2
  [*] --> PENDING: offer sent (rider RESERVED)
  PENDING --> ACCEPTED: rider accepts before expires_at
  PENDING --> DECLINED: rider declines
  PENDING --> EXPIRED: offer-expiry job fires
  PENDING --> CANCELLED: order cancelled / reassigned
  DECLINED --> [*]: release rider, next candidate
  EXPIRED --> [*]: release rider, next candidate (+ rider acceptance stat)
  ACCEPTED --> [*]
```

### 2.4 Copilot request
```mermaid
sequenceDiagram
  participant Op as Ops user
  participant A as API (copilot module)
  participant L as LLM API
  participant RO as Postgres (read-only role, copilot_* views)
  Op->>A: POST /ops/copilot/chat
  A->>A: rate limit (user) + daily budget check
  A->>L: system prompt + tools schema + user msg
  L-->>A: tool_call(get_dispatch_decision, {orderId})
  A->>RO: SELECT from copilot_dispatch_decisions (Zod-validated args)
  A->>L: tool result wrapped in <data> (untrusted)
  L-->>A: answer
  A->>A: groundedness check (IDs/numbers appear in tool results)
  A-->>Op: answer + citations + suggested actions (not executed)
```

## 3. Deployment

### 3.1 Local (Docker Compose)
```mermaid
flowchart TB
  subgraph Host["Developer laptop"]
    subgraph DC["docker compose"]
      pg[(postgis 17-3.5 :5432)]
      rd[(redis :6379)]
      ml[ml service :8001]
    end
    subgraph DT["docker compose -f docker-compose.test.yml"]
      pgt[(postgis dispatch_test :5433 tmpfs)]
      rdt[(redis :6380 tmpfs)]
    end
    api[api :3000 npm run dev]
    wk[worker npm run dev]
    web[vite :5173]
    sim[simulator CLI]
  end
  api --> pg & rd
  wk --> pg & rd & ml
  web --> api
  sim --> api
```
Apple Silicon note: the official `postgis/postgis` image is amd64-only; on arm64 Macs use the multi-arch image chosen in ADR-0003.

### 3.2 Target production shape (deployment decided in T38 / ADR-0010)
```mermaid
flowchart LR
  U[Users] --> LB[HTTPS LB / reverse proxy\nsticky sessions for WS]
  LB --> W1[web static CDN]
  LB --> A1[api #1] & A2[api #2]
  A1 & A2 --> R[(Redis)]
  A1 & A2 --> P[(Postgres+PostGIS)]
  K1[worker #1] & K2[worker #2] --> R & P & M[ml]
```

## 4. Module structure

### 4.1 Backend (`apps/server/src`)
| Path | Contents | Depends on |
|---|---|---|
| `config/settings.ts` | Zod-validated env, test-DB guard, `redacted()` | — |
| `lib/` | errors, ids (uuidv7), geo helpers, clock, rng, pagination, idempotency middleware | config |
| `db/` | `createPool(url)`, `withTx()`, `migrate.ts`, `migrations/*.sql`, `seed/` | config |
| `redis/` | `createRedis()`, `keys.ts`, `lua/*.lua` + typed wrappers | config |
| `domain/` | **pure**: `order-state.ts`, `offer-state.ts`, `rider-state.ts`, `dispatch/{candidates,scoring,strategies,batching,config,timing}.ts`, `geo.ts`, `location-validation.ts`, `pricing.ts` | nothing with I/O |
| `modules/auth` | register/login/refresh/logout, `requireAuth`, `requireRole` | db, redis |
| `modules/restaurants` | listing, menu, owner settings | db |
| `modules/orders` | create (idempotent), lifecycle actions, tracking | domain, db, outbox |
| `modules/riders` | shifts, location ingest, offers accept/decline, tasks, earnings | domain, db, redis |
| `modules/dispatch` | `DispatchService` (trigger, search, score, reserve, offer, expire, re-dispatch), config | domain, db, redis, ml client |
| `modules/ops` | riders/orders/zones queries, analytics, reassign, config, alerts | db, redis |
| `modules/copilot` | chat orchestration, `tools/*.ts`, guardrails, budget | llm client, ro db |
| `events/` | outbox relay, stream consumer framework (groups, retries, DLQ), event schemas | db, redis |
| `jobs/` | queue definitions + processors: dispatch-trigger, offer-expiry, rider-sweeper, outbox-relay, analytics-rollup, ml-refresh | modules |
| `realtime/` | Socket.IO server, auth handshake, room policy, throttled emitters | redis adapter |
| `clients/` | `MlClient` (http + circuit breaker + fake), `LlmClient` (openai-compatible + fake) | config |
| `app.ts` | `buildApp(deps)` composes routers + middleware | all modules |
| `worker.ts` | `buildWorker(deps)` composes processors + consumers | all modules |
| `entrypoints/{api,worker}.ts` | create real deps, listen, graceful shutdown | app/worker |

### 4.2 Frontend (`apps/web/src`)
| Path | Contents |
|---|---|
| `app/` | router, providers (QueryClient, Auth, Socket), role guards, layout |
| `lib/` | `api-client.ts`, `socket.ts`, `auth-store.ts`, `geo.ts`, `query-keys.ts`, `format.ts` |
| `components/` | Button, Badge(status), Table, Drawer, Countdown, MapBase, EmptyState, ErrorState, Spinner |
| `features/auth` | login/register pages |
| `features/customer` | restaurant list, menu, cart, checkout, tracking, history |
| `features/restaurant` | order queue, order card actions, settings/menu availability |
| `features/rider` | shift toggle, location sharer, offer card, task flow, earnings |
| `features/ops` | live map, orders table, order detail (timeline, decision explainer), analytics, config, alerts, `copilot/` |

### 4.3 Other packages
- `packages/shared/src`: `schemas/*.ts` (Zod request/response per module), `enums.ts` (statuses, roles), `errors.ts` (codes), `events.ts` (socket event names + payload schemas), `index.ts`.
- `apps/simulator/src`: `world/` (city, zones, restaurants, riders, demand), `live/` (API driver), `offline/` (discrete-event engine using `@server/domain`), `scenarios/*.json`, `report.ts`.
- `services/ml`: `app/` (FastAPI main, routes, model loader, schemas, settings), `training/` (export, features, train_eta.py, train_demand.py, evaluate.py), `models/` (versioned artifacts), `tests/`.

## 5. Cross-cutting decisions (see ADRs)
ADR-0013 Redis delayed-job scheduler (replaces BullMQ) · ADR-0001 monorepo + single server codebase · 0002 Express 5 · 0003 Postgres+PostGIS+Redis GEO split · 0004 outbox + Redis Streams (BullMQ part superseded by 0013) · 0005 sequential offers + atomic Lua reservation · 0006 auth tokens · 0007 Leaflet + OSM, straight-line × detour factor (no routing engine in P0) · 0008 ML service in Python with baselines · 0009 LLM copilot read-only, provider-agnostic, Gemini default · 0010 deployment (TBD) · 0011 dual-mode simulator.
