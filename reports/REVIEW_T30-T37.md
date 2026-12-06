# REVIEW T30–T37 (Phase 4: ML, copilot, load, hardening, README) — 2026-12-06, pre-deploy (R4)

## Summary
Phase 4 adds the ML service (ETA and demand models that beat their baselines by ~53–56 % on held-out simulated
days, with a 150 ms timeout, breaker and heuristic fallback), the read-only ops copilot (separate DB role over
PII-free views, wrapped tool data, groundedness check, human-run actions, budgets), k6 load tests, a hardening pass
(generated authorization matrix, secret scan, failure tests) and a README whose numbers all point to reports.
Verification: `make check` green (6 + 344 + 12 + 51 web + 14 ML), `make test-e2e` 7/7, `npm audit` 0, secret scan
clean over all 44 commits, domain coverage 98.6 % lines. **No High findings; deployment (T38) may start.** One
Low bug was fixed in this review (E021). The main open risks are things only the human can unblock: copilot
quality is unmeasured (no key yet), the Python dependencies are unaudited (pip-audit not approved yet), and the
ingest latency target was missed on the laptop and needs a re-run on real infrastructure.

## Findings
| # | Severity | Area | Finding | Evidence | Fix |
|---|---|---|---|---|---|
| 1 | Medium | deps / security | Python dependencies have never been audited: `pip-audit` is required by security.md but not installed (download not approved). The ML service is internal (token-protected, not public), which limits exposure. | CHECKPOINT_R4 commands table | Q5: approve `pip-audit`; run before T38 goes public. |
| 2 | Medium | performance | Location ingest p95 239 ms at 1,450 req/s vs target ≤ 50 ms at 2,500 req/s. Profiling points at the overloaded 8 GB laptop (API idle 66 %, swapping), not the code, but this is unproven until re-measured. | `reports/load-2026-12-06.md` | T38: re-run `location_ingest.js` against the deployed stack from a separate machine (small scale first). |
| 3 | Medium | copilot | Copilot accuracy and safety are unmeasured with a real model; only the fake-LLM tests and the dry run (32/32 gold facts reachable) exist. README says so. | T34 evidence, `docs/EVAL.md` | Q4 (👤 key + gold verification) → `make seed-eval && make eval-copilot`. Keep `COPILOT_ENABLED=false` in the public deployment until then. |
| 4 | Low (fixed) | copilot | The per-minute limiter was wrapped in a bare `catch {}`: a Redis failure was reported as `429 COPILOT_BUDGET_EXCEEDED` and never logged. | `copilot/service.ts enforceBudgets` | **Fixed in this review (E021)**; regression test in `copilot.test.ts`. |
| 5 | Low | copilot | The global daily token budget is check-then-spend, so concurrent in-flight questions can overshoot it by at most one answer each (bounded by 20/min per user). | `copilot/service.ts` | Accept; document in LLM_COPILOT if it ever matters (a Lua reserve-then-settle would close it). |
| 6 | Low | realtime | Commit → socket push p95 (ADR-0004 target ≤ 300 ms) is still unmeasured; k6 has no socket client in the current scripts. | `reports/load-2026-12-06.md` §Not measured | T38 staging: measure with a small Socket.IO client script. |
| 7 | Low | ML | ETA model is off (`ML_ETA_ENABLED=false`) pending Q3, so the online accuracy table in `evals/ml/results.md` is empty and the dispatch path in production uses the heuristic. | `evals/ml/results.md` | Q3 approval → enable, re-run compare, fill the online table. |
| 8 | Low | tests | E016/E017 (and older E001/E013) have regression tests under other names, not the `regression: <id>` prefix testing.md asks for; the matrix of bug → test in CHECKPOINT_R4 is therefore partly manual. | CHECKPOINT_R4 inventory | Rename when those files are next touched (no behaviour change). |
| 9 | Low | deps | `prom-client` is deprecated and ESLint 9 is out of support (R1 #5, still open). No known vulnerabilities. | npm warnings | Q5 approval → upgrade in one commit. |
| 10 | Low | demo UX | R3 follow-ups F6 (drop pin defaults to the city centre) and F7 (ops map / restaurant queue read the newest 100 orders) were planned "before T37" and are still open. The demo script tells the presenter to place the pin. | PROGRESS follow-ups | Do F6/F7 before recording the demo GIF. |

## Tests that pass for the wrong reason
- `authz-matrix.test.ts` checks that allowed roles pass the **role** check, not that the call succeeds: with a fake id most allowed calls end in 400/404. Ownership (restaurant A vs B, customer vs other customer) is tested per module, not in the matrix.
- Copilot tests script the fake LLM's tool calls, so they prove the guardrails and plumbing, not that a real model chooses the right tools.
- The suspend UI test mocks fetch; the server-side behaviour is covered separately in `ops.test.ts`.

## Layers present but not effective
- The ML ETA path is fully built and tested but switched off (finding 7), so the live system runs on the heuristic.
- `runOncePerPeriod` and the alert claim matter only with ≥ 2 instances; the deployment in T38 will likely run one of each, so they are insurance, not exercised.

## Process
- One commit per task T30–T37 (T34 and T37 committed with their 👤 parts open, as the rules allow).
- ERRORS.md grew by E016–E021; two bugs (E018 three missing endpoints, E021) were found by new review tooling rather than by users — the generated matrix paid for itself.
- Incidents were recorded honestly: the placeholder LLM key sent 32 synthetic questions to Gemini (T34), k6 used ~9 GB on the human's laptop (T35). Both led to code/process changes (placeholders treated as unset; SharedArray + ask before heavy runs).
- Coverage finally captured (asked since R1): domain 98.6 %, overall 84.6 % lines.

## Fix order
1. Finding 4: done (E021).
2. Before T38 goes public: findings 1 (pip-audit, needs Q5), 3 (copilot stays disabled publicly until evaluated).
3. During T38: findings 2 and 6 (measure on real infrastructure).
4. Findings 7, 9, 10 when the human approves Q3/Q5 and before recording the demo; finding 8 opportunistically.
