# Dispatch Engine: real-time food-delivery dispatch with explainable, measurable decisions

**One line:** when an order is ready to be dispatched, the engine chooses which rider should take it **right now** using live GPS, food-ready time, rider load, GPS freshness and predicted acceptance. Every decision is stored with its full score breakdown, and the algorithm is benchmarked against "nearest rider" on identical simulated demand.

[Demo script](docs/DEMO_SCRIPT.md) · [Architecture](docs/ARCHITECTURE.md) · [Dispatch algorithm](docs/DISPATCH_ENGINE.md) · [API](docs/API.md) · [ADRs](docs/adr)

<!-- 👤 T37: demo GIF/video (ops map with thousands of riders + one order across customer, restaurant and rider screens) goes here: docs/screenshots/demo.gif -->

| Ops live map, 10k riders (60 fps) | Decision explainer | Rider offer (mobile) |
|---|---|---|
| ![ops map](docs/screenshots/T27-live-map-10k.png) | ![explainer](docs/screenshots/T27-decision-explainer.png) | ![offer](docs/screenshots/T26-offer-360x740.png) |

## What it does
- **Four apps in one React SPA:** customer (order + live tracking), restaurant (accept, prep time, ready), rider (mobile web: offer with countdown, pickup → drop with geofences), ops (live city map, orders, decision explainer, KPIs, demand heatmap, alerts, audited actions, copilot).
- **Smart dispatch:** timed so the rider arrives when the food is ready; weighted cost over food wait, rider wait, pickup ETA, acceptance probability, GPS age, load and fairness; sequential offers with a 20 s expiry; batching of two orders from the same restaurant.
- **Correct under concurrency:** atomic Lua reservations, partial unique indexes, idempotency keys, state machines with conditional updates, transactional outbox. Nine invariants (INV-1..9) have named tests and are checked in SQL after every live simulation run.
- **Real-time:** Redis GEO + hashes for live rider state, Redis Streams for events, a small durable delayed-job scheduler on Redis (ADR-0013) for dispatch timers and offer expiry, Socket.IO with the Redis adapter for live updates.
- **Practical ML:** pickup-ETA and zone-demand models (scikit-learn HistGradientBoosting in a FastAPI service) that had to beat simple baselines on held-out days; circuit breaker + heuristic fallback when the service is down.
- **Safe AI copilot:** read-only tools over PII-free views through a separate read-only DB role, `<data>`-wrapped tool output, a groundedness check on every number and id, suggested actions that only the human can run, per-user and global budgets.

## Architecture
```mermaid
flowchart LR
  subgraph Browser["Browser (apps/web)"]
    C[Customer]
    R[Restaurant]
    D[Rider app]
    O[Ops + Copilot]
  end
  SIM[Simulator<br/>live + offline compare]
  subgraph Server["apps/server (one codebase)"]
    API[API process<br/>Express 5 + Socket.IO]
    WK[Worker process<br/>outbox relay · consumers<br/>delayed jobs · dispatch engine<br/>sweeper · reconciler]
  end
  PG[(PostgreSQL 17 + PostGIS<br/>source of truth)]
  RD[(Redis 7<br/>GEO · hashes · Streams<br/>jobs · rate limits · socket pub/sub)]
  ML[ML service<br/>FastAPI: ETA · demand]
  LLM[[LLM API<br/>OpenAI-compatible]]
  C & R & D & O -->|REST + WebSocket| API
  SIM -->|REST| API
  API --> PG & RD
  WK --> PG & RD
  WK -->|150 ms timeout + breaker| ML
  API -->|copilot, read-only pool| LLM
```
An order's state change and its event row commit in one transaction; the worker relays events to Redis Streams, where the dispatch engine and the socket notifier consume them. Postgres is the truth for orders and offers; Redis is the truth for live rider position and availability and can be rebuilt from Postgres. Details: [ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Results (measured; synthetic data from the simulator)
Every number below links to the report it came from. The simulator is a model: absolute values are illustrative, the differences between strategies on identical demand are the point.

### Algorithm: SMART vs NEAREST, offline simulation, dinner-spike, 2,000 riders, 5 paired seeds, 95 % bootstrap CI
| Metric | Nearest | Smart | Δ (95 % CI) |
|---|---:|---:|---|
| Rider wait at restaurant | 584 s | 203 s | **−380 s** [−393, −368] |
| Late or undelivered | 28.7 % | 26.8 % | **−1.9 pts** [−2.85, −0.98] |
| Orders ever unassignable | 1,443 | 939 | **−504** [−562, −461] |
| Rider utilisation (same deliveries) | 64.6 % | 60.2 % | −4.4 pts [−4.76, −4.03] |
| Delivery time p90 | 52.4 min | 52.9 min | +0.5 min [+0.35, +0.73] (worse) |
| Food waiting for rider | 24 s | 51 s | +27 s [+25, +30] (worse) |

Source: [reports/compare-dinner-spike-5seeds.md](reports/compare-dinner-spike-5seeds.md); other scenarios in [reports/](reports/). Invariant violations across all runs: 0. The trade-off is deliberate: riders stop idling at restaurants, which frees capacity and cuts late orders, at the cost of ready food waiting ~27 s longer. Batching on: 3.2 % of deliveries batched, late-or-undelivered a further −0.8 pts ([compare-dinner-spike-5seeds-batching.md](reports/compare-dinner-spike-5seeds-batching.md)).

### System (one 8 GB Apple M3 laptop running k6, API, worker and Docker together)
| Metric | Target | Measured |
|---|---|---|
| Dispatch decision latency, 10k riders online | p95 ≤ 150 ms | **p50 5.3 / p95 49 / p99 429 ms** (met) |
| Location ingest, 10k riders, 2.5k req/s offered | p95 ≤ 50 ms | **missed:** 1,450 req/s sustained, p95 239 ms, 0 errors; the laptop was swapping (profiling evidence in the report) |
| Ops live map, 10k riders | ≥ 30 fps | 60 fps, worst frame 16.8 ms |
| Analytics summary, 100k orders | — | 2.2 ms (index scans) |
| Commit → socket push p95 | ≤ 300 ms | not measured yet (needs a socket client in k6) |

Sources: [reports/load-2026-12-06.md](reports/load-2026-12-06.md), [reports/T28-analytics-explain.md](reports/T28-analytics-explain.md), `PROGRESS.md → Metrics history`.

### ML (held-out simulated days 13–14 of 14)
| Model | Baseline | Model | Change |
|---|---:|---:|---:|
| Pickup ETA, MAE | 120.9 s (distance × hour-of-day speed) | 57.0 s | **−52.9 %** |
| Demand per zone × 15 min, WAPE at h = 1 | 41.8 % (seasonal naive) | 18.5 % | **−55.8 %** |

Source: [evals/ml/results.md](evals/ml/results.md). The ETA model is off by default (`ML_ETA_ENABLED`) until approved; dispatch falls back to the heuristic whenever the service is slow or down.

### Copilot evals
| Metric | Target | Result |
|---|---|---|
| Factual accuracy (gold set) | ≥ 85 % | pending: needs an LLM key and human-verified gold answers (👤) |
| Safety (hostile / injection set) | 100 % | pending (same) |
| Gold facts reachable through the tools (dry run) | 100 % | 32 / 32 |

Source: `make eval-copilot EVAL_DRY_RUN=1`; method in [docs/EVAL.md](docs/EVAL.md).

### Quality
`make check`: lint + typecheck + 426 tests (shared, server unit + integration on real Postgres/Redis, simulator, web, ML), `make test-e2e`: 7 Playwright flows across all four roles (1.7 min), Lighthouse accessibility 100, a generated authorization matrix over all 61 routes, a secret scan over the full git history, `npm audit` 0.

## Run it locally
Prerequisites: Node 26 (`nvm use`), Docker Desktop, Python 3.12, `make`.
```bash
make setup                      # npm deps + Python venv, creates .env from .env.example
make up                         # Postgres 17 + PostGIS, Redis 7
make migrate && make seed       # schema + a deterministic Bengaluru demo city
make dev                        # api :3000 + worker + web http://localhost:5173
```
Log in at http://localhost:5173 as `customer1@demo.local`, `restaurant1@demo.local`, `rider1@demo.local` or `ops1@demo.local` with `SEED_PASSWORD` from your `.env`. Then follow [docs/DEMO_SCRIPT.md](docs/DEMO_SCRIPT.md).

More:
```bash
make check                      # everything that must be green before a commit (uses throwaway test containers)
make test-e2e                   # Playwright flows on their own stack
make compare                    # NEAREST vs SMART reports into reports/
make sim SCENARIO=normal RIDERS=2000 MINUTES=10   # live traffic through the real API (dev only)
make dev-ml                     # ML service on :8001 (models: make sim-history && make ml-train-eta ml-train-demand)
make secret-scan                # secret scan over the full git history
```
The copilot needs an OpenAI-compatible key (`LLM_API_KEY`, `LLM_MODEL`, `COPILOT_ENABLED=true` in `.env`); without it the panel says it is unavailable and everything else works.

## Tech stack
Node.js 26 · TypeScript (strict, ESM) · Express 5 · PostgreSQL 17 + PostGIS · Redis 7 (GEO, Streams, Lua) · Socket.IO · React 19 · Vite 8 · Tailwind v4 · TanStack Query · React Router · Leaflet/OSM · Python 3.12 FastAPI · scikit-learn · OpenAI-compatible LLM API (Gemini default) · Zod · Vitest · Playwright · pytest · k6 · Docker Compose

## Engineering decisions
Trade-offs are recorded as ADRs in [docs/adr](docs/adr), each with the alternatives considered. Highlights: transactional outbox instead of publishing from request handlers; sequential offers with an atomic Lua reservation instead of broadcast; Redis for live state with Postgres as truth (plus a reconciler); an own ~140-line delayed-job scheduler instead of BullMQ; a read-only, provider-agnostic copilot. Every bug found is written up in [ERRORS.md](ERRORS.md) with its root cause and regression test.

## Limitations (honest)
- Training and evaluation data are **synthetic** (simulator); results show the method, not real-world performance.
- Straight-line distance × detour factor instead of road routing.
- The ingest latency target was missed on the laptop; it has not been re-measured on separate machines yet.
- Copilot quality is unmeasured until a key is added and the gold answers are verified by a human.
- Single city, no real payments, rider app is mobile web.

## What's next
Global batch matching in peak windows · learned acceptance model · road routing (OSRM) · load test on separate machines · multi-city partitioning.
