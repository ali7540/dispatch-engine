# REVIEW T23–T29 (Phase 3: web apps) — 2026-12-05, commit b4e8f1f

## Summary
Phase 3 delivers the four role apps on one Vite/React shell plus the server endpoints they needed (tracking,
rider shift state, ops orders/detail/reassign/zones/riders/audit, analytics, versioned config, alerts).
Verification: `make check` green (6 shared + 208 server + 12 simulator + 45 web tests) and `make test-e2e` 7/7 in
four consecutive runs (1.7–1.8 min) on an isolated stack (test DB, own ports, 5 s offers). DEMO-1 and DEMO-2 run
end to end in real browsers across four roles; the ops map holds 60 fps panning with 10k riders in the index;
analytics queries are index scans over 100k orders. No High findings. Two Medium issues are fixable now
(findings 1–2); the rest are scheduled.

## Findings
| # | Severity | Area | Finding | Evidence | Fix |
|---|---|---|---|---|---|
| 1 | Medium | realtime / rider app | After an ops **reassign** the previous rider gets no socket event: the notifier sends `rider:task-updated` only to `order.assignedRiderId`, which is already NULL. The old rider keeps seeing the task until the 10 s poll, and could tap "Arrived" (the server refuses it, so no data harm). | `realtime/notifier.ts` `onOrderEvent`; `dispatch/engine.ts reassignByOps` payload has `previousRiderId` | **Fixed in this review (E015):** the notifier also tells `previousRiderId` / `riderId` from the event payload; regression test in `ops.test.ts`. |
| 2 | Medium | realtime / scale-out | The alert relay runs in **every** API instance and emits through the Redis adapter, so with N API instances each alert reaches ops N times. One instance today, so not visible. | `realtime/notifier.ts alertsTick` | T36 (with review R2 #8): Redis lock or `SET NX` per alert id before emitting. |
| 3 | Medium | customer UX | If the customer never moves the pin, the order goes to the city-centre default point with whatever address they typed. Real apps require placing the pin. | `features/customer/DropPicker.tsx` (default `CITY_CENTER`) | Follow-up F6: require one map click (or "use my location") before checkout; e2e then clicks the map. |
| 4 | Low | ops map | The map's order markers come from the 100 most recent orders filtered to active ones, so at high volume older active orders are missing from the map. | `features/ops/LiveMap.tsx` | F7: a dedicated `status=active` filter (server side) for the map. |
| 5 | Low | restaurant panel | The queue loads the newest 100 orders without paging; a very busy kitchen could have older open orders fall off. | `features/restaurant/OrderQueue.tsx` | F7 (same server filter: active orders only). |
| 6 | Low | analytics | `utilisationPct` is approximate (assigned→delivered time, batches double-count overlap; not zone-filtered). Documented in API.md and the tile hint. | `analytics/repo.ts utilisation` | Revisit when shifts record busy time (T31/T35). |
| 7 | Low | security tests | Ops routes all use `requireRole('ops')`, but 403 is tested only for orders, reassign and analytics; zones / riders / audit / alerts / config GET rely on the same middleware without their own test. | `ops.test.ts`, `analytics.test.ts` | F3 (T36): generated authorization matrix over the router table. |
| 8 | Low | customer | Cart and drop pin live in memory, so a reload empties the cart. Acceptable for v1 (no stored PII in the browser); noted for UX. | `features/customer/cart-store.ts` | Optional: sessionStorage for the cart only (never tokens). |
| 9 | Low | ops UI | Ops sees full rider names (changed during verification; ops may see them, security.md). Customers still see first names only. | `ops/repo.ts userNames` | None. |

## Tests that pass for the wrong reason
- DEMO-1 has a single online rider, so the browser run shows "only eligible rider" and never a real ranking. Ranking
  and the explainer numbers are covered by `ops.test.ts` (two riders) and unit tests; the e2e only proves the table
  shows the API's numbers.
- Component tests replace react-leaflet with stand-ins (jsdom cannot draw maps). The real map is covered only by
  Playwright (DEMO-1, perf run), not by component tests.
- The perf run injects riders straight into Redis (no pings), so it measures map rendering + snapshot streaming,
  not the location pipeline (that is T35's k6 test).

## Layers present but not effective
- `order:rider-location` updates the customer map, but the e2e checks the rider marker only through the
  "is delivering your order" text; marker movement itself is not asserted.
- Alerts feed: live push is unit-tested through `alertsTick`; no e2e triggers an alert (DEMO-5 territory, T36).

## Process
- One commit per task (T24–T29) plus one verification commit — better than Phases 1–2.
- ERRORS.md grew by E012–E014 (one real server bug from the live run, one SQL NULL bug caught by a new test, one
  test-fixture bug). E2E found no product bug, but caught the suite itself breaking the login rate limit — fixed
  by throttling the client, not by loosening the limit.
- Open: T23 AC4 Lighthouse score (needs the human's OK to install `lighthouse`). Coverage report still not captured
  (asked at R1/R2) → capture at T30 start.

## Fix order
1. Finding 1: done (E015).
2. Findings 3–5 as follow-ups F6/F7 before T37 (demo polish).
3. Findings 2 and 7 in T36; finding 6 with T31/T35.
