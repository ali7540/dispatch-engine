# REVIEW T01–T12 (Phase 1) — 2026-12-05, commit adf4e7f

## Summary
Phase 1 is verified on the human's Mac: `make migrate`, `make seed` and `make check` all pass (lint, typecheck, 122 tests: 6 shared + 116 server). Layering, DI and the test-isolation guard are solid. There are no High findings that block Phase 2. Two Medium items become Phase 2 work, because Phase 2 is where they start to matter.

## Findings
| # | Severity | Area | Finding | Evidence | Fix |
|---|---|---|---|---|---|
| 1 | Medium | riders | A rider suspended mid-shift can keep pinging, and their Redis hash keeps `status=IDLE`, so Phase 2 dispatch would treat them as a candidate. `account_status` is only checked at shift start. | `modules/riders/service.ts` `ping()` uses `onShiftState` only | **T13/T15:** candidate filter excludes suspended riders; suspension (T36 ops) calls `setOffline`. Folded into T13 (`filterCandidates` takes `suspended`). |
| 2 | Medium | orders | The idempotent response is stored after the order transaction commits. A crash in between leaves the key "in progress" for 24 h (PROGRESS K3). | `lib/idempotency.ts` | **T16:** offer-accept idempotency uses the same helper; move response storage into the caller's transaction (helper accepts `tx`). Tracked as F2. |
| 3 | Medium | tests | E002 (dedicated Redis connection for blocking reads) and E003 (`replaced_by` chain) have no direct regression tests. | ERRORS.md E002/E003 | Add `regression: E002` and `regression: E003` tests in T15 (when more consumers are added). |
| 4 | Low | events | The relay keeps a DB transaction open during Redis XADD (≤ 500 events). That's fine at our scale, but it holds row locks for longer. | `events/relay.ts` | Leave as is; revisit in the T35 load test. |
| 5 | Low | deps | prom-client is deprecated (→ @prometheus-io/client) and ESLint 9 is out of support. | npm warnings | Upgrade in T36 hardening. |
| 6 | Low | process | Phase 1 commits were reconstructed per task at the end of one session, and T09+T10 share a commit. | git log | Accepted for Phase 1. From Phase 2 on, each drop is committed in task order with its tests. |

## Tests that pass for the wrong reason
None found. The INV-4 timeline test correctly caught E005 on the first real run.

## Layers present but not effective
- The `ai-safety` and `dispatch-safety` rules target code that doesn't exist yet. Expected at this stage.
- The `/metrics` token check only applies in production. Intended, but the dev server must not be exposed publicly (noted for T38).

## Process gaps
- ERRORS.md has 5 entries (E001–E005), which is healthy.
- Coverage threshold configured; first coverage report to be captured at R2.

## Fix order
1. Finding 1 → in T13/T15 (candidate filter + suspended check).
2. Finding 2 → in T16 (idempotent accept).
3. Finding 3 → regression tests in T15.
4. Findings 4–5 → T35/T36.
