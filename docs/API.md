# API reference (v1)

Base URL `/api/v1`. JSON, camelCase. Times are ISO-8601 UTC strings. Money is integer paise. Coordinates are `{ "lat": number, "lng": number }`. Request/response schemas are defined in Zod in `packages/shared/src/schemas/` and **this document must match them** (checked at each review checkpoint).

## 1. Conventions

### 1.1 Auth
`Authorization: Bearer <accessToken>` on every endpoint except `/auth/register`, `/auth/login`, `/auth/refresh`, `/healthz`, `/readyz`. Refresh token is the httpOnly cookie `de_rt` (path `/api/v1/auth`).

### 1.2 Error envelope
```json
{ "error": { "code": "INVALID_TRANSITION", "message": "Order cannot be picked up before food is ready", "details": { "from": "AT_PICKUP", "action": "pickedUp", "reason": "FOOD_NOT_READY" }, "requestId": "01J..." } }
```
`details` is optional and never contains secrets or other users' data. Validation errors: `details.issues = [{ "path": "items.0.quantity", "message": "Must be ≥ 1" }]`.

### 1.3 Error codes
| Code | HTTP | When |
|---|---|---|
| VALIDATION_ERROR | 400 | Zod validation failed |
| UNAUTHENTICATED | 401 | Missing/invalid/expired token |
| FORBIDDEN | 403 | Wrong role or not the owner |
| NOT_FOUND | 404 | Resource missing **or not visible to caller** |
| CONFLICT | 409 | Unique constraint (e.g. email taken) |
| INVALID_TRANSITION | 409 | State machine rejected the action (`details.from`, `details.action`, `details.reason`) |
| OFFER_NOT_PENDING | 409 | Offer already accepted/declined/cancelled |
| RIDER_UNAVAILABLE | 409 | Rider not on shift / at capacity / suspended |
| RESTAURANT_CLOSED | 409 | Ordering from closed restaurant |
| ITEM_UNAVAILABLE | 409 | Menu item unavailable (`details.itemIds`) |
| OFFER_EXPIRED | 410 | Offer past `expiresAt` |
| IDEMPOTENCY_KEY_REUSED | 422 | Same key, different request body |
| OUT_OF_SERVICE_AREA | 422 | Coordinates outside city bbox / no zone |
| LOCATION_REJECTED | 422 | Ping failed validation (`details.reason`) |
| GEOFENCE_VIOLATION | 422 | Rider too far for arrived/picked-up/delivered (`details.distanceM`) |
| RATE_LIMITED | 429 | Rate limit hit (`Retry-After` header) |
| COPILOT_BUDGET_EXCEEDED | 429 | Per-user daily or global token budget exhausted |
| DEPENDENCY_UNAVAILABLE | 503 | DB/Redis down (readiness) or LLM down (copilot) |
| INTERNAL | 500 | Unexpected error (logged with requestId) |

### 1.4 Idempotency
`Idempotency-Key: <uuid>` **required** on `POST /orders` and `POST /rider/offers/:id/accept`. Same key + same body within 24 h → the original response replayed (same status/body, header `Idempotent-Replayed: true`). Same key + different body → 422. Keys are scoped per user.

### 1.5 Pagination
`?limit=20&cursor=<opaque>` (limit ≤ 100). Response `{ "items": [...], "nextCursor": "..." | null }`.

### 1.6 Rate limits (Redis sliding window, keyed by **user id**; auth routes by IP + email)
| Route group | Limit |
|---|---|
| `POST /auth/login` | 10/min per IP and 5/min per email |
| `POST /auth/register` | 5/hour per IP |
| `POST /rider/location` | 1/s per rider (burst 3) |
| `POST /rider/locations/batch` | 6/min per rider |
| `POST /orders` | 10/min per customer |
| Offer accept/decline | 30/min per rider |
| `/ops/copilot/*` | 20/min and 200/day per user + global daily token budget |
| Everything else | 300/min per user |

## 2. Health
| Method | Path | Auth | Response |
|---|---|---|---|
| GET | `/healthz` | none | `200 {"status":"ok"}` |
| GET | `/readyz` | none | `200 {"db":"ok","redis":"ok"}` or `503` |
| GET | `/metrics` | `Bearer METRICS_TOKEN` (open in dev) | Prometheus text |

## 3. Auth
| Method | Path | Role | Body | Response |
|---|---|---|---|---|
| POST | `/auth/register` | — | `{email, password (≥10 chars), name, phone?}` | `201 {user, accessToken}` + cookie; role = customer |
| POST | `/auth/login` | — | `{email, password}` | `200 {user, accessToken}` + cookie |
| POST | `/auth/refresh` | cookie | — | `200 {accessToken}` + rotated cookie; reuse of old token → 401 + family revoked |
| POST | `/auth/logout` | any | — | `204`, session revoked, cookie cleared |
| GET | `/me` | any | — | `200 {user}` |

`user = { id, email, name, role: "customer"|"restaurant"|"rider"|"ops", restaurantId?, riderId? }`

## 4. Restaurants & menu
| Method | Path | Role | Notes |
|---|---|---|---|
| GET | `/restaurants?lat&lng&limit&cursor` | customer, ops | Open restaurants within 7 km sorted by distance: `{items:[{id,name,location,zoneId,isOpen,distanceM,avgPrepSec}]}` |
| GET | `/restaurants/:id` | customer, ops | `{id,name,location,address,isOpen,menu:[{id,name,pricePaise,isAvailable}]}` |
| GET | `/restaurant/me` | restaurant | Own restaurant incl. `defaultPrepSec` |
| PATCH | `/restaurant/me` | restaurant | `{isOpen?, defaultPrepSec? (300..3600)}` |
| PATCH | `/restaurant/me/menu-items/:itemId` | restaurant | `{isAvailable?, pricePaise? (100..500000)}` |
| GET | `/restaurant/me/orders?status&cursor` | restaurant | Own orders (no exact drop coordinates; `dropArea` = zone name) |

## 5. Orders
| Method | Path | Role | Body / Notes |
|---|---|---|---|
| POST | `/orders` | customer | Idempotency-Key. `{restaurantId, items:[{menuItemId, quantity 1..20}] (1..30), drop:{lat,lng}, dropAddress (≤200), note? (≤200)}` → `201 Order`. Errors: RESTAURANT_CLOSED, ITEM_UNAVAILABLE, OUT_OF_SERVICE_AREA |
| GET | `/orders?cursor` | customer | Own orders |
| GET | `/orders/:id` | customer (own), restaurant (own), rider (assigned), ops | `Order` (fields filtered by role) |
| GET | `/orders/:id/tracking` | customer (own), ops | `OrderTracking = {orderId, status, version, restaurant:{name, location}, drop, foodReadyAt, promisedAt, rider:{firstName, location, lastPingAt}\|null, etaToDoorSec\|null, timeline:[{status, at}]}`; rider only in ASSIGNED/AT_PICKUP/PICKED_UP; ETA uses the hour-of-day speed (falls back to `promisedAt − now` without a live rider) |
| POST | `/orders/:id/cancel` | customer (PLACED only), restaurant (own, before PICKED_UP), ops | `{reason (≤200)}` |
| POST | `/orders/:id/accept` | restaurant (own) | `{prepSec 300..3600}` → ACCEPTED, schedules dispatch |
| POST | `/orders/:id/reject` | restaurant (own) | `{reason: "OUT_OF_STOCK"|"TOO_BUSY"|"CLOSING"|"OTHER", note?}` |
| PATCH | `/orders/:id/prep-time` | restaurant (own) | `{prepSec}` while ACCEPTED..AT_PICKUP and not ready |
| POST | `/orders/:id/ready` | restaurant (own) | sets `foodReadyAt` |
| POST | `/orders/:id/arrived-pickup` | rider (assigned) | geofence 150 m → AT_PICKUP |
| POST | `/orders/:id/picked-up` | rider (assigned) | food ready + geofence → PICKED_UP |
| POST | `/orders/:id/delivered` | rider (assigned) | geofence 200 m → DELIVERED |

```ts
Order = {
  id, status, restaurant:{id,name,location}, customerId, items:[{menuItemId,name,unitPricePaise,quantity}],
  itemsTotalPaise, deliveryFeePaise, totalPaise,
  drop:{lat,lng} /* customer, assigned rider, ops only */, dropAddress, dropZoneId, note,
  prepSec, readyAtEstimate, foodReadyAt, dispatchAt, promisedAt,
  assignedRider?:{id, firstName}, batchId?,
  placedAt, acceptedAt, assignedAt, pickedUpAt, deliveredAt, cancelledAt, cancelReason, version
}
```

## 6. Rider
| Method | Path | Body / Notes |
|---|---|---|
| GET | `/rider/shift` | `RiderShiftState = {onShift, shiftId, startedAt, status, activeOrders, gpsAgeSec}`: shift from Postgres, live status and GPS age from Redis (rider app after a reload, T26) |
| POST | `/rider/shift/start` | → `{shiftId, status:"IDLE"|"BUSY"}` (BUSY when the rider still carries an order from before, e.g. after being swept offline with food in the bag; ERRORS E012). The rider only becomes a dispatch candidate once a fresh ping (GPS age ≤ 30 s) exists (INV-6) |
| POST | `/rider/shift/end` | Fails with INVALID_TRANSITION if active orders exist |
| POST | `/rider/location` | `{lat, lng, accuracyM, speedMps?, headingDeg?, recordedAt}` → `204` or 422 LOCATION_REJECTED `{reason}` |
| POST | `/rider/locations/batch` | `{pings:[...≤30]}` (offline buffer); each validated in order → `{accepted, rejected:[{index,reason}]}` |
| GET | `/rider/offers/current` | `Offer | null` |
| POST | `/rider/offers/:id/accept` | Idempotency-Key → `{order}`; errors OFFER_EXPIRED, OFFER_NOT_PENDING |
| POST | `/rider/offers/:id/decline` | `{reason: "TOO_FAR"|"BREAK"|"VEHICLE_ISSUE"|"OTHER"}` |
| GET | `/rider/tasks` | Active orders with pickup/drop info and next action |
| GET | `/rider/earnings?date=YYYY-MM-DD` | `{deliveries, payoutPaise, onlineSec, busySec}` |

`Offer = { id, orderId, restaurant:{name, location}, dropArea:{zoneName, approxDistanceM}, pickupDistanceM, payoutPaise, isBatch, sentAt, expiresAt }` (exact drop revealed after accept).

## 7. Ops
| Method | Path | Notes |
|---|---|---|
| GET | `/ops/riders?bbox=minLng,minLat,maxLng,maxLat&status&limit≤5000` | Live riders from Redis (GEO index + hashes, same source as `ops:riders-snapshot`) `{items:[{id,lat,lng,status,gpsAgeSec,activeOrders}]}`; bbox defaults to the city bbox; malformed or inverted bbox → 400 (T36) |
| GET | `/ops/riders/:id` | `OpsRiderDetail = {id, name, vehicle, accountStatus, status, location, gpsAgeSec, activeOrders, shiftStartedAt, recentOffers[≤10]}` (T27) |
| POST | `/ops/riders/:id/suspend` | `{reason (3..200)}` → `{riderId, accountStatus:"SUSPENDED", offerWithdrawn, redispatchedOrderIds, alertedOrderIds}`. Rider → SUSPENDED + OFFLINE, open shift ended, event `rider.suspended`, audited `SUSPEND_RIDER`; pending offer withdrawn (`declineReason: RIDER_SUSPENDED`) and its order re-offered; ASSIGNED and AT_PICKUP orders re-dispatched without the rider; PICKED_UP orders stay with the rider and raise a critical `RIDER_OFFLINE_WITH_FOOD` alert. Already suspended → 409 INVALID_TRANSITION; unknown → 404. A suspended rider cannot start a shift (409 RIDER_UNAVAILABLE) (T36) |
| GET | `/ops/orders?status&zoneId&late&from&to&limit≤100&cursor` | Paginated `OpsOrderListItem = {id, status, restaurantName, pickup, pickupZoneId, dropZoneId, totalPaise, placedAt, promisedAt, deliveredAt, assignedRider, late}`; `zoneId` matches pickup or drop zone; late = past the promise and not delivered, or delivered after it (T27) |
| GET | `/ops/orders/:id` | `OpsOrderDetail = Order + {pickupZoneId, late, timeline:[{type, at, actorUserId, payload}], offers:[OpsOffer], decisions:[DispatchDecision]}`; candidates carry `riderName` (T27) |
| POST | `/ops/orders/:id/reassign` | `{reason (3..200)}` → `202`; ASSIGNED/AT_PICKUP → DISPATCHING excluding the current rider (released), audited `REASSIGN`. Choosing a specific rider is not offered in v1. 409 from other states |
| POST | `/ops/orders/:id/retry-dispatch` | UNASSIGNABLE → DISPATCHING, audited |
| GET | `/ops/zones` | `[{id,name,boundary(GeoJSON)}]` |
| GET | `/ops/zones/:id/stats?window=15m|1h` | `ZoneStats = {zoneId, window, onlineRiders, idleRiders, activeOrders, avgPickupEtaSec, lateOrders}` (default 15m). Riders count by their last sampled position; activeOrders = open orders picked up in the zone; avgPickupEtaSec = mean predicted pickup ETA in the window; lateOrders = deliveries that finished late in the window + open orders already past their promise. Unknown zone → 404 (T36) |
| GET | `/ops/analytics/summary?from&to&zoneId?` | `AnalyticsSummary` = DISPATCH_ENGINE §13 KPIs over orders **placed** in [from, to) (default last 24 h, max 31 days; zone = pickup zone): orders, delivered, cancelled, unassignable, deliveryP50/P90Sec, latePct, riderWaitAvgSec, foodWaitAvgSec, offerAcceptancePct, offersPerAssignedOrder, utilisationPct (approx.), dispatchLatencyP50/95/99Ms. Cached 30 s (T28) |
| GET | `/ops/analytics/timeseries?metric&bucket=5m\|15m\|1h&from&to&zoneId?` | `metric ∈ orders, delivered, late_pct, delivery_p50_sec, acceptance_pct, dispatch_p95_ms` → `{metric, bucket, points:[{t, value}]}`, every bucket present (counts 0, rates null when empty), ≤ 2000 points, cached 30 s |
| GET | `/ops/analytics/eta-accuracy?from&to` | Online pickup-ETA error per model version: `{from, to, items:[{modelVersion, n, maeSec, baselineMaeSec}]}` over legs that reached the restaurant in the range (T31) |
| GET | `/ops/demand/forecast?horizonMin=15\|30\|45\|60` | `DemandForecastView = {generatedAt, modelVersion, horizonMin, zones:[{zoneId, zoneName, buckets:[{start, predicted}], predictedTotal, availableRiders, suggestion:{shortfallRiders, fromZoneId, fromZoneName, message}\|null}]}`. Forecasts come from the worker's `ml-refresh` (every 5 min → `demand_forecasts`); available = IDLE riders whose last sampled position is in the zone; a suggestion appears when forecast > idle riders × 2 orders/h (display-only, T32) |
| GET | `/ops/config/dispatch` | `{version, strategy, weights, reason, updatedBy (name), updatedAt}` |
| PUT | `/ops/config/dispatch` | `{strategy:"NEAREST"\|"SMART", weights:{all 8, ranges in shared WEIGHT_RANGES}, reason (3..200)}` → new version, audited `UPDATE_DISPATCH_CONFIG` (before/after in details); the engine reads it on its next attempt |
| GET | `/ops/alerts?limit&cursor` | `{items:[{id,type,severity,orderId,riderId,message,createdAt,resolvedAt}], nextCursor}` newest first; new alerts are also pushed live as `ops:alert` (API polls every 5 s) |
| GET | `/ops/audit?limit&cursor` | `{items:[{id, actorUserId, actorName, action, targetType, targetId, reason, details, createdAt}], nextCursor}` newest first (T27) |

`DispatchDecision = { id, orderId, attemptNo, strategy, decidedAt, latencyMs, radiusM, candidatesConsidered, chosenRiderId, weights, modelVersions:{eta, acceptance}, candidates:[CandidateBreakdown ≤10] }` (see DISPATCH_ENGINE §5.3)

## 8. Copilot (ops only)
| Method | Path | Notes |
|---|---|---|
| POST | `/ops/copilot/chat` | `{conversationId?, message (1..1000)}` → `{conversationId, answer, citations:[{toolCallId, tool, args, rows}], suggestedActions:[{type:"RETRY_DISPATCH"\|"REASSIGN"\|"OPEN_ORDER", orderId, label}], usage:{inputTokens, outputTokens}, latencyMs}`. Limits → `429 COPILOT_BUDGET_EXCEEDED` (per user 20/min, 200/day; global daily tokens). Copilot off / LLM down → `503 DEPENDENCY_UNAVAILABLE` "Copilot unavailable". Ungrounded answers (after one retry) → "I couldn't verify that…" (T33) |
| GET | `/ops/copilot/conversations/:id` | `{conversationId, messages:[{role, content, citations, suggestedActions, at}]}`; another user's conversation → 404 |
| POST | `/ops/copilot/explain-assignment/:orderId` | Same response shape; the model is offered only `get_dispatch_decision` |

LLM unavailable → `503 DEPENDENCY_UNAVAILABLE` with message "Copilot unavailable"; the rest of ops works.

## 9. Dev/simulator (only when `SIM_ENABLED=true` and `NODE_ENV !== "production"`, ops role)
| Method | Path | Notes |
|---|---|---|
| POST | `/dev/sim/tokens` | `{role: "rider"\|"restaurant"\|"customer", count 1..20000}` → `{role, expiresInSec, items:[{userId, token, restaurantId?}]}`; riders = simulated riders only; 6 h tokens (bypasses login rate limit) |
| POST | `/dev/sim/rider-tokens` | `{count}` → same as `tokens` with role rider |
| POST | `/dev/sim/runs` | `{scenario, seed, config?}` → `201 {id, strategy, startedAt}` (a `sim_runs` row, mode `live`) |
| POST | `/dev/sim/runs/:id/finish` | `{metrics?}` → runs the SQL invariant checker over the run window: `{id, finishedAt, invariants:[{id, description, violations, examples}], invariantsPassed, db:{orders, delivered, late, p50_delivery_sec}}` |
| POST | `/dev/sim/reset` | Deletes operational rows (orders, offers, decisions, events, shifts, location history, sim runs) and `de:*` Redis keys in the **dev DB only**; `403` unless the DB name ends with `_dev` |

## 10. Socket.IO
Connect: `io(API_URL, { auth: { token } })`. Server validates the token; invalid → `connect_error` `UNAUTHENTICATED`. On connect the server auto-joins: `user:{id}`, plus `rider:{id}` (riders), `restaurant:{id}` (restaurant users), `ops` (ops).

### Client → server
| Event | Payload | Rules |
|---|---|---|
| `order:subscribe` | `{orderId}` | customer (own), ops; ack `{ok}` or `{error}` |
| `order:unsubscribe` | `{orderId}` | — |
| `ops:viewport` | `{bbox:[minLng,minLat,maxLng,maxLat], statuses?}` | ops only; replaces previous viewport |

### Server → client
| Event | Room | Payload |
|---|---|---|
| `order:status` | `order:{id}`, `restaurant:{rid}`, `ops` | `{orderId, status, at, version}` |
| `order:rider-location` | `order:{id}` (ASSIGNED..PICKED_UP) | `{orderId, lat, lng, etaToNextStopSec, distanceToNextStopM, at}` (≤ 1/2s) |
| `restaurant:new-order` | `restaurant:{rid}` | `Order` (restaurant view) |
| `rider:offer` | `rider:{id}` | `Offer` |
| `rider:offer-cancelled` | `rider:{id}` | `{offerId, reason}` |
| `rider:task-updated` | `rider:{id}` | `{orderId, status}` |
| `ops:riders-snapshot` | per-socket | `{at, riders:[{id,lat,lng,status}]}` (1/s, viewport only, ≤ 5000) |
| `ops:order-updated` | `ops` | `{orderId, status, zoneId, late}` |
| `ops:alert` | `ops` | `Alert` |

All payload schemas: `packages/shared/src/events.ts`.

## Change log
| Date | Change |
|---|---|
| 2026-11-30 | v1 drafted |
| 2026-12-06 | T36: `GET /ops/riders`, `POST /ops/riders/:id/suspend`, `GET /ops/zones/:id/stats` implemented (they were documented since v1 but missing; found by the generated authorization-matrix test, E018). The matrix test now fails if a route is undocumented or a documented route is missing |
| 2026-12-06 | T33: copilot endpoints implemented (limits, 503, conversation ownership) |
| 2026-12-06 | T32: `/ops/demand/forecast` implemented (shape extended with zoneName, predictedTotal, suggestion object) |
| 2026-12-06 | T31: `/ops/analytics/eta-accuracy` |
| 2026-12-05 | T28: analytics summary/timeseries (cached 30 s), versioned dispatch config with weight ranges, alerts list + live relay |
| 2026-12-05 | T27: ops orders list/detail, reassign (no riderId in v1), zones, rider detail, audit; ops socket payload schemas in shared |
| 2026-12-05 | T26: `GET /rider/shift`; `rider:task-updated` / `rider:offer-cancelled` payload schemas in shared |
| 2026-12-05 | T24: `OrderTracking` shape; `order:status` / `order:rider-location` payload schemas in `packages/shared` (validated by the web client) |
