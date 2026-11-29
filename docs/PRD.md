# PRD: Dispatch Engine (food delivery)

Status: v1.0 (agreed 2026-11-30) · Owner: human · Changes only via the change log at the bottom.

## 1. Overview
A food-delivery platform whose core is a **real-time dispatch engine**. When an order is ready to be dispatched, the engine picks the best rider using live GPS, the restaurant's food-ready time, rider load, GPS freshness and predicted acceptance. It explains every decision, survives failures (rider ignores offer, GPS goes stale, worker restarts) and is measured against a "nearest rider" baseline in a simulator with 10k+ riders.

**Why it exists (resume framing):** it shows real-time systems (geo-indexing, streams, sockets), correctness under concurrency (atomic reservation, idempotency, state machines, outbox), measurable optimisation (A/B in simulation) and practical AI (ETA/demand models with baselines, a grounded read-only LLM copilot).

### Users
| Role | Goal |
|---|---|
| Customer | Order food, see the rider live, get it on time |
| Restaurant | Accept orders, set prep time, mark food ready, avoid riders waiting or food going cold |
| Rider | Get sensible offers, accept/decline quickly, follow a clear pickup → drop flow |
| Ops | See the whole city live, understand and fix problems, tune dispatch, ask "why?" |

## 2. Functional requirements
Priority: **P0** = must ship, **P1** = should ship, **P2** = stretch.

### Auth (AUTH)
- **FR-AUTH-1 (P0)** Customers self-register with email + password. Restaurant, rider and ops accounts are created by seed scripts (and by ops in stretch).
- **FR-AUTH-2 (P0)** Login returns a short-lived access token; refresh rotates via httpOnly cookie; logout revokes the session.
- **FR-AUTH-3 (P0)** Role-based access (customer, restaurant, rider, ops) plus ownership checks on every resource.

### Customer (CUS)
- **FR-CUS-1 (P0)** Browse open restaurants near a chosen drop location; view menu with availability and prices.
- **FR-CUS-2 (P0)** Place an order (cart → checkout) with a drop pin + address text + optional note (≤ 200 chars). Server computes totals. Idempotent submission.
- **FR-CUS-3 (P0)** Live tracking page: status timeline, rider marker while assigned/picked up, ETA to door.
- **FR-CUS-4 (P1)** Cancel while `PLACED` (free). Order history list.

### Restaurant (RES)
- **FR-RES-1 (P0)** Live incoming-order queue (socket push + sound/badge).
- **FR-RES-2 (P0)** Accept with prep time (default from restaurant settings) or reject with reason.
- **FR-RES-3 (P0)** Mark food ready; adjust prep time while preparing.
- **FR-RES-4 (P1)** Toggle open/closed and item availability.

### Rider (RID)
- **FR-RID-1 (P0)** Start/end shift. While on shift, share location (browser geolocation, or a "simulate movement" dev toggle).
- **FR-RID-2 (P0)** Receive an offer with countdown (pickup area, approximate drop area, distance, payout); accept or decline with reason.
- **FR-RID-3 (P0)** Task flow: navigate to restaurant (external map link) → arrived → picked up (only when food ready) → arrived → delivered, enforced by geofences.
- **FR-RID-4 (P1)** Batched second pickup from the same restaurant shown as one combined trip.
- **FR-RID-5 (P1)** Today's earnings and completed deliveries.

### Dispatch engine (DSP)
- **FR-DSP-1 (P0)** Order lifecycle state machine exactly as `DISPATCH_ENGINE.md §2`; invalid transitions rejected.
- **FR-DSP-2 (P0)** Dispatch timing: dispatching starts at `dispatch_at = ready_at − expected pickup ETA − buffer`, not at order placement, so riders don't wait at restaurants.
- **FR-DSP-3 (P0)** Candidate search with Redis GEO and expanding radius; exclude stale GPS, offline, suspended and full-capacity riders.
- **FR-DSP-4 (P0)** Two strategies: `NEAREST` (baseline) and `SMART` (weighted cost: food wait, rider wait, pickup ETA, acceptance probability, GPS age, load, fairness). Switchable at runtime by ops.
- **FR-DSP-5 (P0)** Sequential offers with TTL (20 s); on decline/expiry, offer the next candidate; max attempts and radius expansion; then `UNASSIGNABLE` + ops alert + auto-retry.
- **FR-DSP-6 (P0)** Atomic rider reservation: no rider ever holds two pending offers or exceeds capacity, even under concurrent dispatches.
- **FR-DSP-7 (P0)** Stale rider handling: no ping for 120 s → offline; an assigned rider who goes stale before pickup is unassigned and the order re-dispatched.
- **FR-DSP-8 (P0)** Every decision persisted with candidates, score breakdown, weights and model versions (explainability).
- **FR-DSP-9 (P1)** Batching: add a second order from the same restaurant to a rider who hasn't picked up yet, within ready-time and detour limits.
- **FR-DSP-10 (P1)** Ops manual reassign / retry dispatch (audited).

### Ops dashboard (OPS)
- **FR-OPS-1 (P0)** Live city map: riders (colour by status) in viewport, active orders, zone boundaries; click for detail drawer.
- **FR-OPS-2 (P0)** Orders table with filters (status, zone, late) and an order detail page: event timeline, offers, and the dispatch decision explanation (candidate table with score breakdown).
- **FR-OPS-3 (P0)** KPI dashboard: delivery time p50/p90, late %, offer acceptance rate, avg rider wait at restaurant, avg food wait, rider utilisation, unassignable count; by zone and time range.
- **FR-OPS-4 (P1)** Dispatch config page: strategy + weights (versioned, audited).
- **FR-OPS-5 (P1)** Demand heatmap (forecast next 60 min per zone) + rider repositioning suggestions (zones with forecast demand > available riders).
- **FR-OPS-6 (P1)** Alerts feed: unassignable orders, stale assigned riders, location rejections spike, stream lag.

### Simulator (SIM)
- **FR-SIM-1 (P0)** Synthetic city (Bengaluru bounding box, 12 zones, ~300 restaurants), configurable riders (up to 10k+), demand curve with lunch/dinner peaks, prep-time distributions, rider acceptance behaviour, GPS noise/dropouts.
- **FR-SIM-2 (P0)** **Live mode**: drives the real system through its public APIs (riders ping, accept/decline, move; customers order; restaurants accept/ready) for demos and load.
- **FR-SIM-3 (P0)** **Offline compare mode**: discrete-event simulation using the same domain scoring code at accelerated time; same seed → same results; outputs a NEAREST vs SMART report.
- **FR-SIM-4 (P1)** Scenario files: normal day, dinner spike, rain (slower speeds), rider shortage, GPS outage in one zone.

### ML (ML)
- **FR-ML-1 (P1)** ETA model for rider → restaurant travel time, served by the ML service; heuristic fallback; must beat the baseline by the target in EVAL.md to be enabled.
- **FR-ML-2 (P1)** Demand forecast per zone per 15-minute bucket for the next 60 minutes; seasonal-naive baseline.
- **FR-ML-3 (P2)** Learned acceptance-probability model (heuristic in P0/P1).

### AI copilot (AI)
- **FR-AI-1 (P1)** Ops chat copilot answering operational questions via read-only tools (order lookup, decision explanation, zone stats, late orders, rider summary, demand forecast).
- **FR-AI-2 (P1)** "Explain this assignment" button on an order: plain-English explanation grounded in the stored decision.
- **FR-AI-3 (P1)** Suggested actions (e.g. "retry dispatch for order X") returned as data; executed only by the ops user via normal endpoints.
- **FR-AI-4 (P1)** Eval harness with gold Q&A, groundedness and hostile prompt-injection cases.

## 3. Non-functional requirements
- **NFR-1 Correctness:** invariants INV-1..9 (`.claude/rules/dispatch-safety.md`) hold under concurrent load; verified by tests and by a post-run invariant checker on simulator runs.
- **NFR-2 Latency:** dispatch decision (candidate search + scoring) p95 ≤ 150 ms with 10k riders; API p95 ≤ 200 ms for reads; location ingest p95 ≤ 50 ms.
- **NFR-3 Freshness:** ops map shows rider positions with ≤ 2 s delay at p95 (excluding device delay).
- **NFR-4 Resilience:** worker restart loses no orders or offers (outbox + durable jobs); ML/LLM outage degrades gracefully (heuristics, copilot disabled message).
- **NFR-5 Security:** OWASP basics, per-user rate limits, RBAC + ownership, no secrets in repo, PII minimised (see security rules).
- **NFR-6 Observability:** structured logs with request id, Prometheus metrics, health/ready endpoints.
- **NFR-7 Reproducibility:** `make setup && make up && make migrate && make seed && make dev` works on a fresh macOS/Linux machine with Docker; compare runs are deterministic by seed.
- **NFR-8 Cost:** free tiers only (OSM tiles, Gemini free tier or any OpenAI-compatible free key, local Docker).

## 4. Key behaviours that must be demonstrable (demo script)
- **DEMO-1** Place an order as customer → restaurant accepts → rider gets an offer **timed so they arrive when the food is ready** → pickup → delivery, all live on three screens.
- **DEMO-2** Rider ignores an offer → it expires in 20 s → next best rider is offered automatically (visible in the order timeline).
- **DEMO-3** Two orders race for the same idle rider (scripted) → exactly one gets them; the other goes to the next rider (INV-2).
- **DEMO-4** Kill the worker mid-dispatch → restart → pending offers/orders resume correctly (outbox + delayed jobs).
- **DEMO-5** GPS goes stale for an assigned rider before pickup → auto-unassign and re-dispatch; ops alert shown.
- **DEMO-6** Compare report: SMART vs NEAREST on the same seed (dinner-spike scenario) with the metrics table.
- **DEMO-7** Ops map with 10k simulated riders moving smoothly; load-test numbers shown.
- **DEMO-8** Copilot: "Why was order X given to rider Y and not Z?" → grounded answer with cited decision data; a prompt-injection note in an order doesn't change its behaviour.

## 5. Scale targets
| Dimension | Design for (architecture supports) | Demonstrate (measured on a laptop) |
|---|---|---|
| Active riders | 50k per city, horizontally partitioned by city | 10k simulated riders, pings every 4 s (2.5k pings/s) |
| Orders | 2k orders/min per city | 300 orders/min sustained for 10 min in live sim |
| Dispatch latency | p95 ≤ 150 ms | measure + record p50/p95/p99 |
| Socket fan-out | 5k concurrent ops/customer sockets per node (Redis adapter, multiple nodes) | 500 concurrent customer tracking sockets + 5 ops dashboards |
| Data | 90 days of orders, sampled location history (partitioning in stretch) | 1–2 simulated weeks for ML training |

Record measured values in `PROGRESS.md → Metrics history` and the README results table. **Never claim a number that wasn't measured.**

## 6. Scope
**In scope:** everything P0; P1 as time allows in task order; one city; INR; English UI; web apps (rider app is mobile web).
**Out of scope:** real payments (prices shown, no payment gateway), native mobile apps, real road routing (straight-line × detour factor unless the OSRM stretch is done), multi-city operations, customer support chat, promotions/coupons, ratings, push notifications outside the browser, real rider onboarding/KYC.

## 7. Deliverables
1. Monorepo with all four apps, worker, simulator, ML service; `make` commands working.
2. Docs in `docs/` kept in sync; ADRs for key decisions.
3. Test suite: unit, integration, e2e, invariant, regression, ML and copilot evals.
4. `reports/`: compare report (NEAREST vs SMART), load-test report, review reports.
5. README with architecture diagram, results table (measured), demo GIF/video (👤), and an honest limitations section.
6. Deployed demo URL (👤, platform decided at T37).

## 8. Change log
| Date | Change | Reason | Approved by |
|---|---|---|---|
| 2026-11-30 | v1.0 created | Initial agreed design | human |
