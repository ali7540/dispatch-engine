# Checkpoint R4 — Phase 4 (T30–T37), pre-deploy — 2026-12-06

Range: `c2f2c2c..HEAD` (after R3). Evidence only; the review is in `reports/REVIEW_T30-T37.md`.

## Commands
| Command | Result |
|---|---|
| `make check` | green: lint, typecheck (tsc + mypy --strict), 6 shared + 344 server + 12 simulator + 51 web + 14 ML tests |
| `make test-e2e` | 7/7 in 1.7 min (DEMO-1, DEMO-2, cancel, 4 × login by role) |
| `npm audit` / `npm audit --omit=dev` | 0 vulnerabilities (after the `ws` override, T36) |
| `pip-audit` | **not run**: not installed; download needs approval (PROGRESS Q5) |
| `make secret-scan` | history: 44 commits → 0 findings; working tree → 0 findings |
| Coverage (unit, `src/domain/**`) | lines 98.6 %, branches 93.4 % (target ≥ 90 %) |
| Coverage (unit + integration, server `src/**`) | lines 84.6 %, branches 76.0 % (target ≥ 70 %) |

## Tasks in range
| Task | Title | Ticked | Commit | Open |
|---|---|---|---|---|
| T23 | Lighthouse follow-up | ✔ | 6f4bb2e | — |
| T30 | ML service skeleton + Node client | ✔ | a44ef82 | — |
| T31 | ETA model | ✔ | 4e3d710 | 👤 Q3: approve `ML_ETA_ENABLED=true` (AC3 rollout) |
| T32 | Demand forecast | ✔ | b73660a | — |
| T33 | Copilot backend | ✔ | 228b7e5 | — |
| T34 | Copilot UI + evals | ✘ | 53aa400 | 👤 Q4: LLM key + gold answers verified → `make eval-copilot` |
| T35 | Load tests | ✔ | 5ea981e | ingest target missed (documented with profiling) |
| T36 | Resilience + security | ✔ | 4e67026 | pip-audit, prom-client / ESLint upgrades wait for Q5 |
| T37 | README, demo | ✘ | e176780 | 👤 Q6: demo GIF/video, fresh-clone run |

## Test inventory (it-blocks)
- Server: 107 unit, 171 integration (+ parametrised cases: 344 run). Web: 51 component. Simulator: 12. ML (pytest): 14. E2E: 7.
- `invariant:` tests: INV-1 ×2, INV-2 ×3, INV-3..INV-9 ×1 each.
- `regression:` names present for E002, E003, E005, E006, E009, E010, E011, E012, E014, E015, E018, E019, E020, E021. E001, E013, E016, E017 are covered by tests listed in ERRORS.md under other names; E004, E007, E008 have no automated test (reasons in ERRORS.md).

## Config drift
- Every variable read by `apps/server/src/config/settings.ts` is in `.env.example`.
- In `.env.example` but not in server settings (all expected): `POSTGRES_*`, `POSTGIS_IMAGE`, `DB_APP_PASSWORD`, `DB_COPILOT_RO_PASSWORD` (Docker init), `ML_MODELS_DIR` (ML service settings), `SIM_API_URL`, `SIM_OPS_EMAIL`, `SIM_OPS_PASSWORD` (simulator CLI), `VITE_*` (web build).
- `process.env` outside settings.ts: `apps/simulator/src/cli/live.ts` only (separate CLI app; server unaffected).

## Docs drift
- Router vs `docs/API.md`: enforced by `authz-matrix.test.ts` (61 routes, router = matrix = API.md). It found E018 in T36 (3 documented endpoints missing; implemented).
- Migrations vs `docs/DB_SCHEMA.md`: every table and view created by `0001`–`0006` is named in DB_SCHEMA.md; T36 Redis keys added.
- Fixed in T37: ARCHITECTURE / DISPATCH_ENGINE / TESTING still described BullMQ (replaced by ADR-0013).

## Security self-check
- Routes without `requireRole`: `/healthz`, `/readyz`, `/metrics` (token outside dev), `/auth/register|login|refresh` (public by design), `/auth/logout`, `/me` (any authenticated user). Everything else role-checked; matrix test proves 401/403 per role.
- SQL: bound parameters only; the copilot uses a separate read-only role that can read only `copilot_*` views (`copilot.test.ts > read-only pool`).
- Rate limiters and keys: general per user id (auth middleware), login per IP + per email, register per IP, orders per customer id, location / batch per rider id, offer actions per rider id, copilot per user id per minute + per day + global daily tokens.
- Secrets: none in history (scan above); `.env` git-ignored; settings refuse production without `COOKIE_SECURE`, `METRICS_TOKEN`, a ≥ 32-byte `JWT_SECRET`.

## ERRORS.md entries in range
E016, E017 (T32/T33), E018, E019, E020 (T36), E021 (this review) — 6 entries.

## Metrics measured in range
ETA MAE −52.9 % and demand WAPE −55.8 % vs baselines (held-out simulated days, `evals/ml/results.md`); dispatch decision p95 49 ms with 10k riders, location ingest p95 239 ms at 1,450 req/s (target missed) (`reports/load-2026-12-06.md`); coverage above.

## Open questions / known issues
Q2 GitHub repo + CI, Q3 ETA flag, Q4 copilot key + gold verification, Q5 downloads (pip-audit, prom-client successor, ESLint 10), Q6 demo GIF + fresh-clone run; K3 idempotency response stored after commit (F2); F6 drop pin default, F7 active-orders filter.
