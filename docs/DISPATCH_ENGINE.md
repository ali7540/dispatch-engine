# Dispatch Engine: domain specification

The heart of the project. Implementation: `apps/server/src/domain/**` (pure) + `modules/dispatch` (I/O). Safety rules: `.claude/rules/dispatch-safety.md`.

## 1. Glossary
| Term | Meaning |
|---|---|
| `ready_at` | When food is expected ready = `accepted_at + prep_sec` (updated by prep-time changes; replaced by `food_ready_at` when marked ready) |
| `dispatch_at` | When dispatching starts for an order |
| Pickup ETA | Rider's travel time from current position to restaurant |
| Rider wait | Time a rider waits at the restaurant for food = `max(0, ready_at − arrival)` |
| Food wait | Time cooked food waits for a rider = `max(0, arrival − ready_at)` (food gets cold, bad for customer) |
| GPS age | `now − last accepted ping time` |
| Candidate | A rider eligible to receive an offer for an order |
| Offer | A time-limited proposal to one rider for one order |
| Batch | A rider carrying 2 orders from the same restaurant |

## 2. State machines

### 2.1 Order
```mermaid
stateDiagram-v2
  [*] --> PLACED
  PLACED --> ACCEPTED: restaurant.accept(prepSec)
  PLACED --> REJECTED: restaurant.reject(reason)
  PLACED --> CANCELLED: customer/ops.cancel
  ACCEPTED --> DISPATCHING: system.startDispatch (at dispatch_at)
  ACCEPTED --> CANCELLED: restaurant/ops.cancel
  DISPATCHING --> ASSIGNED: rider.acceptOffer
  DISPATCHING --> UNASSIGNABLE: system.exhausted
  DISPATCHING --> CANCELLED: restaurant/ops.cancel
  UNASSIGNABLE --> DISPATCHING: system.retry / ops.retryDispatch
  UNASSIGNABLE --> CANCELLED: ops.cancel
  ASSIGNED --> AT_PICKUP: rider.arrivedPickup (geofence)
  ASSIGNED --> DISPATCHING: system.riderLost / ops.reassign
  ASSIGNED --> CANCELLED: restaurant/ops.cancel
  AT_PICKUP --> PICKED_UP: rider.pickedUp (food ready + geofence)
  AT_PICKUP --> DISPATCHING: ops.reassign
  AT_PICKUP --> CANCELLED: ops.cancel
  PICKED_UP --> DELIVERED: rider.delivered (geofence)
  DELIVERED --> [*]
  REJECTED --> [*]
  CANCELLED --> [*]
```
- `food_ready_at` is a separate field set by `restaurant.markReady`, allowed in ACCEPTED, DISPATCHING, UNASSIGNABLE, ASSIGNED, AT_PICKUP.
- Cancel after PICKED_UP is not allowed in v1 (ops would handle offline).
- Every transition: `transition(order, action, ctx) → { next, sideEffects[] } | InvalidTransition`. Side effects are data (e.g. `EmitEvent`, `ReleaseRider`, `ScheduleDispatch`) executed by the service. This keeps the function pure and testable.

### 2.2 Offer
`PENDING → ACCEPTED | DECLINED | EXPIRED | CANCELLED` (all terminal). `expires_at = sent_at + OFFER_TTL_SEC (20)`. Accept after `expires_at` → `OFFER_EXPIRED` even if the expiry job hasn't run yet (check time, not just status).

### 2.3 Rider (live availability, in Redis; mirrored to Postgres on change)
```mermaid
stateDiagram-v2
  [*] --> OFFLINE
  OFFLINE --> IDLE: shift.start (candidate only once GPS is fresh, INV-6)
  IDLE --> RESERVED: reserve (offer sent)
  RESERVED --> IDLE: offer declined/expired/cancelled
  RESERVED --> BUSY: offer accepted
  BUSY --> RESERVED: batch offer sent (active_orders < max_batch)
  BUSY --> IDLE: last active order delivered/unassigned
  IDLE --> OFFLINE: shift.end / stale > 120s
  BUSY --> OFFLINE: stale > 120s (orders before pickup re-dispatched)
```
Rider hash `de:rider:{id}`: `status, lat, lng, last_ping_at, accuracy_m, speed_mps, active_orders, pending_offer_id, shift_id, zone_id, acceptance_rate_7d, idle_since, version`.

## 3. Dispatch timing (FR-DSP-2)
```
expected_pickup_eta = zone_median_pickup_eta(zone, hour)        # from ML or rolling stats; default 600 s (tuned in simulator, T20)
dispatch_at = max(now, ready_at − expected_pickup_eta − DISPATCH_BUFFER_SEC)   # buffer 120 s
```
- On `ACCEPTED`: schedule the delayed job `dispatch-trigger` (ADR-0013 scheduler) with id `dispatch-trigger:{orderId}` at `dispatch_at`; a prep-time change reschedules the same id.
- On prep-time change / mark ready: recompute; if the order is still ACCEPTED, replace the job (new version). If already DISPATCHING, do nothing (the scorer uses the new ready_at).
- `NEAREST` baseline strategy dispatches **immediately at ACCEPTED** (that's how naive systems behave). This difference is part of what the compare report measures.

## 4. Candidate generation (FR-DSP-3)
1. Radius ladder: `[2000, 4000, 7000]` m around the restaurant. For each radius: `GEOSEARCH de:geo:riders FROMLONLAT lng lat BYRADIUS r m ASC COUNT 50 WITHDIST`.
2. Load hashes in one pipeline. Filter (pure function `filterCandidates`):
   - status `IDLE`, or status `BUSY` and batch-compatible (§7)
   - no `pending_offer_id`
   - `gps_age ≤ GPS_STALE_SEC (30)` (INV-6)
   - not suspended, not in the order's `excluded_rider_ids` (riders who declined/expired this order)
   - `active_orders < max_batch`
3. Stop at the first radius yielding ≥ `MIN_CANDIDATES (3)` candidates, or use whatever the largest radius gave.
4. Zero candidates → attempt counts as failed with reason `NO_CANDIDATES`; backoff 15 s and retry (counts toward max attempts).

## 5. Scoring

### 5.1 NEAREST (baseline)
`cost = straight_line_distance_m`. Tie-break per §5.4.

### 5.2 SMART (weighted cost, all terms in "seconds-equivalent")
For each candidate *c* and order *o* at time *now*:
```
eta_pickup  = ETA(c.position → o.restaurant)        # ML model or heuristic (§6)
arrival     = now + eta_pickup + c.remaining_task_sec   # remaining_task_sec > 0 only for batch candidates
rider_wait  = max(0, ready_at − arrival)
food_wait   = max(0, arrival − ready_at)
p_accept    = P_ACCEPT(c, o)                         # heuristic (§6.3) or model
cost =  W_FOOD  * food_wait
      + W_WAIT  * rider_wait
      + W_ETA   * eta_pickup
      + W_ACC   * (1 − p_accept)
      + W_STALE * gps_age_sec
      + W_LOAD  * c.active_orders
      + W_BATCH * is_batch
      − W_FAIR  * min(idle_minutes, 30)
```
| Weight | Default | Why |
|---|---|---|
| W_FOOD | 1.0 | Cold food hurts the customer most; 1 s of food waiting = 1 unit |
| W_WAIT | 0.5 | Rider idle at restaurant wastes fleet capacity but is less customer-visible |
| W_ETA | 0.3 | Prefer shorter travel (fuel, fleet efficiency) even when timing is equal |
| W_ACC | 300 | A likely decline costs ~one offer round-trip (20 s TTL + re-dispatch) plus delay risk ≈ 300 s-equivalent |
| W_STALE | 2.0 | Older GPS = more uncertainty in ETA |
| W_LOAD | 120 | Discourage loading busy riders unless clearly better |
| W_BATCH | 60 | Batching adds delivery delay for the first order |
| W_FAIR | 4 | Riders idle longest get a mild boost (rider earnings fairness), capped at 30 min |

Weights live in `domain/dispatch/config.ts` (defaults) and `dispatch_config` table (runtime, versioned). Changing defaults requires a compare report.

### 5.3 Explanation record (INV-9)
For the top 10 candidates store `{riderId, distanceM, etaPickupSec, arrivalAt, riderWaitSec, foodWaitSec, pAccept, gpsAgeSec, activeOrders, isBatch, idleMinutes, terms: {food, wait, eta, acc, stale, load, batch, fair}, cost, rank}` in `dispatch_decisions.candidates`. The ops UI and the copilot read only this record.

### 5.4 Tie-break
Sort by `cost ASC, gps_age ASC, rider_id ASC`. Deterministic.

## 6. Estimates

### 6.1 Heuristic ETA (always available)
`eta = haversine_m × DETOUR_FACTOR (1.35) / speed(zone, hour)` where `speed` comes from a table of median rider speeds (m/s) per zone and hour, built from history (default 5.5 m/s ≈ 20 km/h; peak hours 4.2 m/s).

### 6.2 ML ETA (FR-ML-1)
`MlClient.predictEta(batch of {from, to, hour, dow, zoneId, riderSpeed7d})` → seconds + model version. One batched call per dispatch decision (≤ 50 candidates). 150 ms timeout → heuristic fallback (`model_versions.eta = "heuristic"`). Used only if `ML_ETA_ENABLED=true` and the model passed its EVAL target.

### 6.3 Acceptance probability (heuristic, FR-ML-3 stretch)
`p = clamp(base_rate_7d × distance_factor × payout_factor, 0.05, 0.98)` with `distance_factor = exp(−max(0, pickup_km − 2) / 4)` and `payout_factor = min(1.1, payout / median_payout)`. `base_rate_7d` = rider's accepted / offered over the last 7 days (prior 0.8 with 10 pseudo-offers).

## 7. Batching (FR-DSP-9)
A BUSY rider is batch-compatible with order *o* if all hold:
- exactly 1 active order, from the **same restaurant**, still in ASSIGNED or AT_PICKUP (not picked up)
- `|ready_at(o) − ready_at(existing)| ≤ BATCH_READY_WINDOW_SEC (300)`
- extra drop distance: `d(drop1, drop2) ≤ BATCH_MAX_DETOUR_M (1500)` and the combined route (restaurant → nearer drop → other drop) ≤ 1.4 × the longer single route (straight-line approximation)
- `riders.max_batch ≥ 2`
`remaining_task_sec` = time until the rider reaches the restaurant (or 0 if already AT_PICKUP).
Code: `domain/dispatch/batching.ts` (`batchRejection` returns the first failed rule); `modules/dispatch/candidate-search.ts` loads the BUSY rider's active order and sets `batchRemainingSec`; the scorer then adds the remaining time to the pickup ETA plus the `batch` bonus term. The offer carries `is_batch`; the rider's task list shows both orders.

## 8. Offer loop (FR-DSP-5)
```
startDispatch(order):
  attempts = order.dispatch_attempts
  loop while attempts < MAX_ATTEMPTS (5):
    ranked = rank(candidates(order))                          # cached ≤ 30 s, recomputed after
    c = first in ranked where reserveRider(c, offerId, ttl) == OK   # Lua, atomic
    if none: attempts++, record NO_CANDIDATES, schedule retry in 15 s, return
    tx: insert offer PENDING, insert dispatch_decision, increment attempts, outbox(offer.sent)
    schedule offer-expiry job (jobId offer-expiry:{offerId}, delay TTL)
    return                                                    # loop continues on decline/expiry event
  → UNASSIGNABLE, outbox(order.unassignable), schedule auto-retry in 60 s (max 3 auto-retries), alert ops
```
- On decline/expiry: release rider (Lua `release-rider.lua` only if `pending_offer_id` matches), add rider to `excluded_rider_ids`, call `startDispatch` again.
- On accept (API): transaction `offer PENDING→ACCEPTED (WHERE status='PENDING' AND expires_at > now)` + `order DISPATCHING→ASSIGNED`; then Redis `confirm-rider.lua` (RESERVED→BUSY, active_orders+1, clear pending). If the Redis step fails, the outbox consumer `offer.accepted` repairs it (idempotent).
- Reservation TTL in Redis = offer TTL + 5 s, so a crashed worker can't leave a rider reserved forever.

## 9. Rider loss and staleness (FR-DSP-7)
`rider-sweeper` job every 10 s:
- gps_age > 30 s → excluded from candidates (no state change)
- gps_age > 120 s → `OFFLINE`; pending offer → CANCELLED; ASSIGNED orders not yet picked up → `system.riderLost` → re-dispatch with the rider excluded; ops alert. PICKED_UP orders → ops alert only (can't re-dispatch food in a bag).
- Redis ↔ Postgres drift check every 60 s (`rebuildRiderState` for mismatches).

## 10. Location validation
Pure `validatePing(prev, ping, now, cityBbox)` → `Accepted | Rejected(reason)`, reasons: `OUT_OF_BOUNDS, LOW_ACCURACY (>100 m), FUTURE_TIMESTAMP (>5 s), TOO_OLD (>30 s), OUT_OF_ORDER (≤ prev.recordedAt), TELEPORT (>120 km/h implied)`.

## 11. Geofences
`PICKUP_GEOFENCE_M = 150`, `DROP_GEOFENCE_M = 200` (GPS noise in dense cities). Checked against the last accepted ping no older than 30 s.

## 12. Pricing (simple, server-only)
`delivery_fee_paise = 2500 + 800 per km beyond 2 km (straight-line pickup→drop × 1.35)`, capped at 9900. `rider_payout_paise = 2000 + 600 per km` (pickup leg + drop leg estimate) + 1000 batch bonus. Integers only.

## 13. Metrics computed (simulator + ops analytics)
| Metric | Definition |
|---|---|
| Delivery time | `delivered_at − placed_at` (p50, p90) |
| Late % | delivered later than `promised_at` (= ready_at + heuristic drop ETA + 5 min, set at ACCEPTED) |
| Rider wait | avg seconds a rider was AT_PICKUP before `food_ready_at` |
| Food wait | avg seconds between `food_ready_at` and `picked_up_at` |
| Offer acceptance | accepted / sent |
| Offers per order | sent / assigned orders |
| Utilisation | rider seconds in BUSY / seconds online |
| Unassignable | orders that hit UNASSIGNABLE |
| Dispatch latency | decision compute time p50/p95/p99 |

## 14. Constants (single source: `domain/dispatch/config.ts`)
`OFFER_TTL_SEC 20 · MAX_ATTEMPTS 5 · RADII [2000,4000,7000] · MIN_CANDIDATES 3 · GPS_STALE_SEC 30 · RIDER_OFFLINE_SEC 120 · DISPATCH_BUFFER_SEC 120 · DEFAULT_PICKUP_ETA_SEC 600 · BATCH_READY_WINDOW_SEC 300 · BATCH_MAX_DETOUR_M 1500 · AUTO_RETRY_SEC 60 · MAX_AUTO_RETRIES 3 · DETOUR_FACTOR 1.35`
