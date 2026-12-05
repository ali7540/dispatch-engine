# REVIEW T13–T22 (Phase 2) — 2026-12-05, commit 3f864c0 + working tree (E007–E009 fixes)

## Summary
Phase 2 is functionally complete and verified by `make check` (181 tests at 3f864c0): dispatch engine, Lua reservations, delayed jobs, rider task flow, realtime gateway, offline simulator with compare reports, batching, and live mode. The safety invariants held in every run so far, including two live runs with the worker killed mid-run. The live runs exposed one High bug (E009, riders swept offline at the start of a second shift), fixed with a regression test. Two Medium items are fixed as part of this review (findings 2 and 3); the rest are scheduled below.

## Findings
| # | Severity | Area | Finding | Evidence (file:line / test) | Fix |
|---|---|---|---|---|---|
| 1 | High (fixed) | riders | New shift kept the previous shift's `last_ping_at`, so the sweeper ended it within ≤ 10 s; every rider returning for a second shift was logged out. Invisible to tests because factories set Redis state directly. | ERRORS E009; `riders/live-state.ts` `setOnShift`; `jobs/sweeper.ts` | Fixed: position fields reset at shift start, silence measured from `max(last ping, shift start)`; regression test in `delivery.test.ts`. |
| 2 | Medium | dispatch / Redis | Postgres and Redis are updated in two steps (accept → `confirmRider`, close offer → `releaseRider`, delivered/cancelled → `completeTask`). A crash between them leaves Redis wrong: e.g. after a crash right after accept commits, the reservation key expires, the Lua self-heal sets the rider back to IDLE with `active_orders` one too low, and the rider could be offered a third order (INV-2 relies on Redis). `rebuildRiderState` exists but only runs when `confirmRider` itself fails. | `modules/dispatch/engine.ts:288`, `redis/lua/reserve-rider.lua:14-17`, `modules/riders/live-ops.ts` | **Fixed in this review:** worker runs a reconciler at start and every 60 s comparing Redis with Postgres (active orders, pending offer) for on-shift riders and rebuilding any that drifted; drift is counted in a metric and logged. Test: `rider-live-ops.test.ts > reconciler repairs active_orders after a simulated crash`. |
| 3 | Medium | realtime / perf | The notifier queries Postgres for **every** accepted GPS ping (≈ 500 queries/s at 2,000 riders) to find orders to stream, although only BUSY riders have any. Also `lastSent` (tracking throttle map) never shrinks. | `realtime/notifier.ts:67-98` | **Fixed in this review:** skip the query unless the rider's Redis status is BUSY; prune `lastSent` entries older than 10 min on each ops tick. |
| 4 | Medium | tests | Test factories (`makeOnlineRider`) write Redis state directly, bypassing the shift API, so lifecycle bugs between shifts (E009) cannot be caught by most tests. | `test/helpers/factories.ts` | E009 test now covers the second-shift path through the API. Rule for Phase 3+: any new rider-flow test uses the API path at least once. |
| 5 | Low | simulator fidelity | Offline sim passes `offers7d` to `acceptanceProbability` (shrinkage towards the prior); the engine does not, so the sim's acceptance model is slightly better informed than production. | `apps/simulator/src/offline/simulation.ts` (attempt), `engine.ts:148` | T31: engine loads `offers7d` with the 7-day rate (riderMeta) so both use the same inputs. |
| 6 | Low | jobs | If a job fails while someone reschedules the same id, the retry overwrites the newer schedule. Only matters for `dispatch-trigger` during a prep-time change racing a failing trigger. | `jobs/scheduler.ts:88-91` | T36: retry only if `K.data[id]` still equals the raw job we ran (same check as `ack`). |
| 7 | Low | consistency | Customer tracking ETA (`notifier.ts`) and the engine use `heuristicEtaSec` with the flat default speed, the same class of inconsistency as E006. | `realtime/notifier.ts:94` | Pass `speedFor(istHourOf(now))` (T24, when the tracking page uses it). |
| 8 | Low | ops | The sweeper runs in every worker instance; with two workers, alerts can be duplicated (actions themselves are idempotent). | `worker.ts` | T36: Redis lock (`SET NX PX`) per sweep. |
| 9 | Low | dev routes | Simulator tokens are stateless 6 h JWTs with a random `sid`, so they cannot be revoked; only issued when SIM_ENABLED and never in production. | `modules/dev/service.ts` | Accepted (dev only). |
| 10 | Low | deps | 3 high `npm audit` findings from socket.io deps still open (F5). | PROGRESS F5 | T36. |

## Tests that pass for the wrong reason
- Most rider tests start from `makeOnlineRider` (Redis written directly), so they never exercised a real shift start → finding 4 / E009.
- `orders.test.ts` hard-codes dispatch times computed from `DEFAULT_PICKUP_ETA_SEC`; when the constant changed, one expectation was missed and failed correctly. Better: compute expectations from the constants (done for new tests; old ones left as explicit examples).

## Layers present but not effective
- Socket push of offers (`rider:offer`) works in tests, but the live simulator polls `GET /rider/offers/current`, so the socket path has not been load-tested. Exercised by the web rider app in T26 and the k6 test in T35.
- `sim_runs.metrics` is written, but nothing reads it yet (ops dashboard T27).

## Process gaps
- Drop B (T19–T22) went into one commit (3f864c0) instead of one per task; accepted, as in Phase 1. Phase 3 commits go per task.
- ERRORS.md grew E006–E009 during Phase 2 — healthy, and three of them came from the simulator, which is what it was built for.
- Coverage report still not captured (R1 asked for it at R2) → capture with the T23 verification run (`npm run test:coverage -w @de/server`).
- T22 AC3/AC4 (live run with deliveries) pending the third live run.

## Fix order
1. Findings 1–3: done in this review (E009 fix, reconciler, notifier filter).
2. T22 AC3/AC4: third live run on the Mac.
3. Finding 4: rule applied from Phase 3 on.
4. Finding 7 → T24; finding 5 → T31; findings 6, 8, 10 → T36.
