# Simulator

`apps/simulator`. Two modes sharing one world model (ADR-0011).

## 1. World model (`src/world/`)
- **City:** Bengaluru bounding box `lat 12.85–13.10, lng 77.45–77.75`; 12 rectangular zones (4×3 grid, named Z01..Z12) seeded into `zones`.
- **Restaurants:** 300, density weighted to central zones; prep time per restaurant ~ LogNormal(mean 12 min, sd 5 min), clamped 5–40 min; restaurants mark ready at `actual_prep = planned × LogNormal(1, 0.15)`, so some run late.
- **Riders:** N (default 2,000; load test 10,000), home zone weighted by demand; speed per zone/hour table (m/s) with peak slowdown (12:00–14:00, 19:00–22:00 → ×0.75) and rain scenario ×0.7; per-rider speed factor ~ N(1, 0.1).
- **Movement:** straight line toward the target with detour factor 1.35 applied to time (not path); GPS noise N(0, 8 m), accuracy 5–30 m, 1% pings dropped, scenario "gps-outage" drops all pings in one zone for 5 min.
- **Rider behaviour:** base acceptance p ~ Beta(8,2) per rider; decline probability rises with pickup distance (same shape as heuristic §6.3 + noise); 3% of offers ignored (expire); idle riders drift toward their home zone; shift lengths 4–8 h.
- **Demand:** orders/min per zone = base × time-of-day curve (lunch and dinner peaks) × zone weight × scenario multiplier; drop points within 6 km of the restaurant.
- **Determinism:** all randomness from a seeded RNG (`seedrandom`-style, injected). Same seed + scenario + strategy → identical event log.

## 2. Live mode (FR-SIM-2): `make sim SCENARIO=normal RIDERS=2000`
- Gets rider tokens via `/dev/sim/rider-tokens`, customer/restaurant tokens via seeded accounts.
- Each simulated rider starts a shift and pings `/rider/location` every 4 s (± jitter). Offers: with ≤ 500 riders each rider opens its own authenticated socket and receives `rider:offer`. Above 500, opening thousands of sockets from one process is unrealistic, so riders poll `GET /rider/offers/current` every 2 s instead (documented trade-off; the offer TTL of 20 s easily absorbs a 2 s poll delay).
- Restaurants accept after 5–60 s, mark ready per their prep model. Customers place orders per the demand curve.
- Runs in real time (wall clock). Used for demos, ops map, load tests and producing realistic event data.
- Writes a `sim_runs` row and, at the end, runs the **invariant checker** (SQL queries asserting INV-1..3, INV-7 over the run's data).

## 3. Offline compare mode (FR-SIM-3): `make compare SCENARIO=dinner-spike SEED=42`
- Discrete-event simulation in process: a priority queue of events (`ORDER_PLACED, RESTAURANT_ACCEPT, FOOD_READY, DISPATCH_TRIGGER, OFFER_RESPONSE, RIDER_ARRIVE, ...`) with a virtual clock. 1 simulated hour ≈ seconds.
- Uses the **same pure domain functions** from `apps/server/src/domain` (state machines, candidate filter, scoring, batching, timing). Geo search is an in-memory grid index (not Redis) with identical radius semantics; a test checks it returns the same set as `GEOSEARCH` on a fixture.
- Runs each strategy on the same seed and scenario; outputs `reports/compare-<scenario>-<seed>.md` + `.json` with the metrics in DISPATCH_ENGINE §13, plus the deltas and 95% bootstrap confidence intervals over 5 seeds (`SEEDS=5`).
- `make sim-history DAYS=14` uses this mode to generate training data (written to the dev DB through repos, flagged `is_simulated`).

## 4. Scenarios (`src/scenarios/*.json`)
`normal`, `dinner-spike` (×2 demand 19:00–21:00), `rain` (speed ×0.7, acceptance −10%), `rider-shortage` (−40% riders), `gps-outage` (zone Z05 no pings 19:30–19:35). Schema validated with Zod.

## 5. Outputs
| Output | Where |
|---|---|
| Compare report | `reports/compare-*.md` (commit the markdown, not huge JSON) |
| Live run metrics | `sim_runs.metrics`, ops analytics |
| Invariant check | printed + `sim_runs.metrics.invariants` (must be all pass) |
