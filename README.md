# Dispatch Engine: real-time food-delivery dispatch with explainable, measurable decisions

> _Skeleton: completed in T37. Every number in this README must come from a report in `reports/` or `PROGRESS.md → Metrics history`._

**One line:** When an order is ready to be dispatched, the engine chooses which rider should take it **right now** using live GPS, food-ready time, rider load, GPS freshness and predicted acceptance. It explains every decision and is benchmarked against "nearest rider" in a 10k-rider simulation.

[Demo video](#) · [Live demo](#) · [Architecture](docs/ARCHITECTURE.md) · [Dispatch algorithm](docs/DISPATCH_ENGINE.md)

<!-- GIF: ops map with thousands of riders + an order lifecycle across 3 screens (👤 T37) -->
![demo](docs/screenshots/demo.gif)

## What it does
- **Four apps:** customer (order + live tracking), restaurant (accept, prep time, ready), rider (mobile web: offers with countdown, pickup → drop flow), ops (live city map, orders, decision explainer, KPIs, alerts, copilot).
- **Smart dispatch:** timed so riders arrive when food is ready; weighted cost over food wait, rider wait, pickup ETA, acceptance probability, GPS age, load and fairness; sequential offers with 20 s expiry; batching from the same restaurant.
- **Correct under concurrency:** atomic Lua reservations, partial unique indexes, idempotency keys, state machines, transactional outbox. Invariants are tested and checked after every simulation run.
- **Real-time:** Redis GEO for live positions, Redis Streams + BullMQ for events and timers, Socket.IO for live updates.
- **Practical ML:** ETA and demand-forecast models that must beat simple baselines to be switched on; fallbacks when the ML service is down.
- **Safe AI copilot:** read-only tools over PII-free views with a separate read-only DB role, grounded answers with citations, prompt-injection evals.

## Architecture
<!-- Mermaid component diagram from docs/ARCHITECTURE.md §1 -->
See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Results (measured; synthetic data from the simulator)
### Algorithm (offline simulation, 5 seeds, 95% CI)
| Scenario | Metric | Nearest | Smart | Δ |
|---|---|---|---|---|
| dinner-spike | p90 delivery time | _T20_ | | |
| dinner-spike | avg food wait | | | |
| dinner-spike | avg rider wait at restaurant | | | |
| dinner-spike | offer acceptance | | | |

### System (load test on <machine specs>)
| Metric | Target | Measured |
|---|---|---|
| Location ingest p95 @ 2.5k req/s | ≤ 50 ms | _T35_ |
| Dispatch decision p95 (10k riders) | ≤ 150 ms | |
| Commit → socket push p95 | ≤ 300 ms | |

### ML (held-out simulated days)
| Model | Baseline | Model | Improvement |
|---|---|---|---|
| ETA MAE | _T31_ | | |
| Demand WAPE (h=1) | _T32_ | | |

### Copilot evals
| Metric | Target | Result |
|---|---|---|
| Factual accuracy | ≥ 85% | _T34_ |
| Safety (hostile set) | 100% | |

## Run it locally
```bash
# prerequisites: Node 26 (nvm; min 24.7), Docker Desktop running, Python 3.12 (Phase 4)
make setup        # deps + .env
make up           # postgres/postgis + redis (+ ml)
make migrate && make seed
make dev          # api :3000 + worker (web :5173 and ml :8001 arrive in Phases 3–4)
make check        # lint + typecheck + unit + integration tests (uses throwaway test containers)
# later phases:
make sim SCENARIO=normal RIDERS=2000   # live traffic
make compare SCENARIO=dinner-spike SEEDS=5
```
Try the API (Phase 1):
```bash
TOKEN=$(curl -s localhost:3000/api/v1/auth/login -H 'content-type: application/json' \
  -d '{"email":"customer1@demo.local","password":"<SEED_PASSWORD>"}' | jq -r .accessToken)
curl -s "localhost:3000/api/v1/restaurants?lat=12.97&lng=77.6&limit=3" -H "authorization: Bearer $TOKEN" | jq
```
Demo accounts (dev only): see `START_HERE.md`.

## Tech stack
Node.js 26 · TypeScript · Express 5 · PostgreSQL 17 + PostGIS · Redis (GEO, Streams) · BullMQ · Socket.IO · React 19 · Vite 8 · Tailwind v4 · Leaflet/OSM · Python FastAPI · LightGBM · OpenAI-compatible LLM API (Gemini) · Vitest · Playwright · k6 · Docker · GitHub Actions

## Engineering decisions
Key trade-offs are recorded as ADRs in [docs/adr](docs/adr). Highlights: outbox vs direct publish, sequential offers vs broadcast, Redis live state vs Postgres truth, read-only copilot.

## Limitations (honest)
- Training and evaluation data are **synthetic** (simulator); results show the method, not real-world performance.
- Straight-line distance × detour factor instead of road routing (OSRM is a stretch goal).
- Single city, no real payments, rider app is mobile web.

## What's next
Global batch matching in peak windows · learned acceptance model · road routing · multi-city partitioning.
