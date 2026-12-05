# Simulator

`apps/simulator`. Two modes sharing one world model (ADR-0011).

## 1. World model (`src/world/`)
Built in T19. Where the build differs from the first design, the design note is kept in *italics* so the change is visible.
- **City:** the same world the seed script builds (`buildWorld()` from `apps/server/src/db/seed/world.ts`, seeded): Bengaluru box `lat 12.85–13.10, lng 77.45–77.75`, 12 zones (4×3), 300 restaurants with planned prep 8–25 min.
- **Restaurants:** accept 5–60 s after an order; actual prep = planned × LogNormal(1, 0.15), so some run late. Popularity is skewed (weight ∝ 1/rank^0.7, ranks shuffled per seed so popular kitchens are spread over the city) — needed for realistic batching.
- **Riders:** N (default 2,000), start at a random point in their home zone; personal speed factor N(1, 0.1); true speed 5.6 m/s, 4.3 m/s in peaks (12–14, 19–22 h) — deliberately a little different from the dispatcher's own table (5.5 / 4.2) so the dispatcher never knows the truth exactly. Travel time = haversine × 1.35 / speed × LogNormal(1, 0.12).
- **Rider behaviour:** base acceptance U(0.6, 0.95) per rider, lowered by pickup distance beyond 2 km and by the scenario; 3% of offers ignored (expire); response after 2–10 s; after a delivery idle riders drift towards a (popularity-weighted) restaurant, like real riders following the demand heat-map. *Design said Beta(8,2) acceptance and drift to home zone; the simpler uniform draw has the same mean, and drift-to-home left hot spots without riders.*
- **GPS:** every rider pings every 4 s; the `gps-outage` scenario stops pings from one zone for 5 minutes, so those riders go stale (INV-6). *Ping noise and dropped pings are only modelled by the live mode (through the real validation code); offline they would not change any decision.*
- **Demand:** Poisson arrivals, rate = scenario base × time-of-day curve (lunch and dinner peaks) × spike multiplier; restaurant by popularity; drop uniformly within 6 km. *Per-zone weights come through restaurant density.*
- **Determinism:** four independent seeded streams (demand, setup, behaviour, popularity). Demand and setup do not depend on dispatch decisions, so NEAREST and SMART see **identical orders and riders** for a seed — a paired comparison.

## 2. Live mode (FR-SIM-2): `make sim RIDERS=200 MINUTES=25 PREP=5-10`
Built in T22 (`src/live/`). Needs the API and worker running (`make dev`), a seeded DB (`make seed`), and in `.env`: `SIM_ENABLED=true`, `SEED_PASSWORD`.
- Logs in as `ops1@demo.local`, opens a `sim_runs` row (`POST /dev/sim/runs`), and gets tokens for simulated riders, restaurant owners and customers from `POST /dev/sim/tokens` (6 h tokens, so long runs never refresh thousands of sessions).
- **Riders** start a shift at a random point near the centre, ping `/rider/location` every 4 s, poll `GET /rider/offers/current` every 2 s (*polling for every rider count: one Node process with thousands of sockets is unrealistic, and a 2 s poll is well inside the 20 s offer TTL*), accept or decline with the same behaviour model, then travel in real time and call arrived-pickup → picked-up (retrying until the food is ready) → delivered, each after a fresh ping at the spot so the server's geofences apply.
- **Restaurants** poll their PLACED orders every 5 s, accept after 5–60 s with prep 8–24 min and mark ready after a noisy prep time. **Customers** place orders at a flat Poisson rate (`--orders-per-hour`, default 600; no time-of-day curve, since demos run at any hour) with an Idempotency-Key. Planned prep is `--prep 5-10` minutes by default so deliveries complete inside a ~25-minute demo (an order needs prep + ~15 min of riding). The end-of-run report breaks API errors down by call, status and reason.
- Every agent is advanced by one 1-second loop; there is no time compression (the server's clock is real).
- At the end it calls `POST /dev/sim/runs/:id/finish`: the server runs the **SQL invariant checker** (`modules/dev/invariants.ts`: INV-1, INV-2 offers + capacity, INV-3, INV-7, INV-9) over the run window and stores the result and order KPIs in `sim_runs.metrics`. The CLI exits non-zero if any invariant failed.
- `POST /dev/sim/reset` empties the operational tables and the `de:*` Redis keys — refused unless the database name ends in `_dev`.

## 3. Offline compare mode (FR-SIM-3): `make compare SCENARIOS=dinner-spike SEEDS=5`
Built in T19–T21 (`src/offline/`, `src/report/`).
- Discrete-event simulation in process: a min-heap of timed events (`ORDER_PLACED, RESTAURANT_ACCEPT, FOOD_READY, DISPATCH_TRIGGER, DISPATCH_ATTEMPT, OFFER_RESPONSE, OFFER_EXPIRE, ARRIVE_PICKUP, PICKUP_DONE, ARRIVE_DROP, GPS_TICK`) with a virtual clock; ties broken by insertion order. A 3-hour evening with 2,000 riders takes 3–13 s.
- Uses the **same pure domain functions** as the server: candidate filter, scoring/ranking, acceptance and ETA estimates, dispatch timing and promise, batching rules, radius ladder and retry constants. Geo search is an in-memory grid (`GridIndex`) with the same semantics as `GEOSEARCH … ASC`; `apps/server/test/integration/sim-grid.test.ts` checks it returns the same riders as real Redis.
- Invariants are asserted during the run (no second pending offer for a rider, never more than 2 orders, nothing picked up before ready); any violation fails the compare CLI.
- Metrics count orders placed after a 30-min warm-up. Headline metric is **late or undelivered %** over all measured orders, so a strategy cannot look good by dropping hard orders.
- Outputs `reports/compare-<scenario>-<n>seeds.md` (committed) and `.json` (git-ignored). `--batching` compares SMART with and without batching instead.
- `make sim-history DAYS=14` (T31) will reuse this engine to generate training data.

## 4. Scenarios (`src/world/scenarios.ts`)
Typed objects (*design said JSON + Zod; plain TypeScript needs no parsing and the compiler checks them*): `normal` (2,000 riders, 1,600 orders/h base), `dinner-spike` (demand ×1.6 19:00–21:00), `rain` (speed ×0.7, acceptance −10 pts), `rider-shortage` (1,200 riders), `gps-outage` (zone Z06 no pings 19:30–19:35), `tiny` (test-sized). Each runs 18:00–21:00 IST.

## 5. Outputs
| Output | Where |
|---|---|
| Compare report | `reports/compare-*.md` (commit the markdown, not huge JSON) |
| Live run metrics | `sim_runs.metrics`, ops analytics |
| Invariant check | printed + `sim_runs.metrics.invariants` (must be all pass) |
