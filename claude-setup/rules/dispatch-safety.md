---
paths:
  - "apps/server/src/domain/**"
  - "apps/server/src/modules/orders/**"
  - "apps/server/src/modules/riders/**"
  - "apps/server/src/modules/dispatch/**"
  - "apps/server/src/jobs/**"
  - "apps/server/src/events/**"
  - "apps/server/src/redis/**"
  - "apps/simulator/**"
---

# Dispatch safety rules (state, concurrency, money-like values, location)

Spec: `docs/DISPATCH_ENGINE.md`. These invariants are **never** relaxed to make a test pass.

## Invariants (each has a test, named `invariant: <id>`)
- **INV-1** An order has at most one `PENDING` offer at a time (DB partial unique index + service check).
- **INV-2** A rider has at most one `PENDING` offer at a time and never more active orders than `riders.max_batch` (default 2).
- **INV-3** An order is assigned to at most one rider; `orders.assigned_rider_id` changes only through `assign`, `unassign` and `reassign` in the state machine.
- **INV-4** Every order/offer/rider state change goes through `src/domain/order-state.ts`, `offer-state.ts` or `rider-state.ts`, uses a conditional update (`WHERE status = expected`), and writes an `order_events` row in the same transaction.
- **INV-5** Accepting an expired or non-pending offer fails with `OFFER_EXPIRED` / `OFFER_NOT_PENDING` and changes nothing. Accept is idempotent per `Idempotency-Key`.
- **INV-6** A rider with GPS older than `GPS_STALE_SEC` (30 s) is never a dispatch candidate.
- **INV-7** `PICKED_UP` requires `food_ready_at IS NOT NULL` and the rider within `PICKUP_GEOFENCE_M` (150 m) of the restaurant. `DELIVERED` requires the rider within `DROP_GEOFENCE_M` (200 m) of the drop point. The simulator respects the same rules.
- **INV-8** Money-like values (`price_paise`, `delivery_fee_paise`, `rider_payout_paise`) are integers, computed on the server only, never taken from the client.
- **INV-9** Every dispatch decision writes a `dispatch_decisions` row with the strategy, weights, model versions and top-10 candidate score breakdown, so every assignment is explainable.

## Concurrency
- Rider reservation is atomic (Lua script `reserve-rider.lua`): it checks status + capacity + no pending offer and sets RESERVED with a TTL = offer TTL + 5 s. Never "read then write" across two round trips.
- Postgres is the source of truth for orders and offers. Redis is the source of truth for **live** rider location/availability and must be rebuildable from Postgres (`rebuildRiderState()`); test that function.
- When Redis and Postgres disagree, Postgres wins; log `state_drift` with both values and repair.
- Offer expiry is a BullMQ delayed job with `jobId = offer-expiry:{offerId}`. The handler must be safe to run after the offer was accepted (no-op).
- Any retry loop has a max attempt count and backoff with jitter; no unbounded loops.

## Location ingestion
- Reject (422 `LOCATION_REJECTED`, reason code) if: outside city bbox, `accuracyM > 100`, `recordedAt` > 5 s in the future or > 30 s old, or implied speed from the last accepted point > 120 km/h (teleport). Rejections are counted in metrics and never update the GEO index.
- Accepted pings update `GEOADD` + rider hash atomically (pipeline/MULTI) and append to the location stream; history persistence is sampled (≥ 30 s apart per rider).

## Determinism
- Scoring and batching functions are pure and deterministic given inputs + seed. The simulator's compare mode must produce identical metrics for the same seed (test it).
- Tie-break order in ranking: cost ↑, gps_age ↑, rider_id ↑ (documented and tested).

## Changing weights or thresholds
- Defaults live in `src/domain/dispatch/config.ts` with a comment pointing to DISPATCH_ENGINE.md. Runtime changes only via `PUT /ops/config/dispatch` (audited, versioned). Changing defaults needs a compare report in `reports/` showing the before/after metrics.
