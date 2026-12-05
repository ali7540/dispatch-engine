# PROGRESS

> The agent reads this first in every session and updates it at `/finish-task`. Keep it truthful; it is the project's memory.

## Current state
**Phase 1 (T01–T12) is code-complete but not yet fully verified.** The build session had no npm/pip access, so the full `make check` has not run yet.
What *was* verified in the build session: 51 pure unit tests (domain state machines, pricing, geo, timing, location validation, ids, seed generator) run with Node's test runner through a local shim; migrations 0001–0002 applied cleanly to Postgres 16 with PostGIS types stubbed; the rate-limit Lua script was checked against Redis 7; all 86 TypeScript files parse; the domain folder typechecks under strict flags.
**Next:** 👤 run `make setup && make up && make migrate && make seed && make check` on your machine (Node ≥ 24.7, Docker running), then commit `package-lock.json`. Fix any failures with `/fix-bug`, tick T01–T12 `[x]`, then do review R1.

## Environment facts
| Item | Value | Verified on | By |
|---|---|---|---|
| Machine arch (`uname -m`) | _unknown_ (👤 fill: arm64 for Apple Silicon / x86_64) | | |
| Node.js | 26.x LTS (`.nvmrc`). **Minimum 24.7** because password hashing uses the built-in `crypto.argon2` (no native addon) | 2026-11-30 | agent |
| npm | _record at T01_ | | |
| Python | 3.12.x | | |
| Docker Desktop | _record at T01_ | | |
| Postgres/PostGIS image | `postgis/postgis:17-3.5` (amd64) or multi-arch `imresamu/postgis:17-3.5` on arm64. **Verify the tag exists** at T01 (ADR-0003) | | |
| Redis image | `redis:7-alpine` or newer; record exact tag | | |
| Express | 5.x (`latest` on npm) | 2026-11-30 (docs) | design |
| Vite / React / Tailwind | Vite 8.x · React 19.2.x · Tailwind CSS 4.2.x (≥ 4.2.2 for Vite 8 support) | 2026-11-30 (web search) | design |
| react-leaflet / leaflet | 5.0.x / 1.9.x (react-leaflet 5 requires React 19) | 2026-11-30 | design |
| BullMQ | 6.x (v6 released Jul 2026; check migration notes) | 2026-11-30 | design |
| TypeScript | `^5.9` pinned on purpose: TypeScript 7 (native) is out, but typescript-eslint needs the JS compiler API. Revisit when typescript-eslint supports TS 7 | 2026-11-30 | agent |
| Vitest / Zod | Vitest 4.1.x (supports Vite 8), Zod 4.4.x | 2026-11-30 (release notes) | agent |
| Other pinned versions | Ranges are in each package.json; the exact versions get locked by `package-lock.json` on first `npm install` (👤 commit it) | | |
| LLM endpoint | `https://generativelanguage.googleapis.com/v1beta/openai/` | 2026-11-30 (Google docs) | design |
| LLM model id | _👤 copy current free-tier Flash/Flash-Lite id from AI Studio at T34_ | | |
| Claude Code instruction files | `CLAUDE.md` imports `@AGENTS.md`; rules in `.claude/rules/*.md` with `paths:` YAML list frontmatter; skills in `.claude/skills/<name>/SKILL.md` with `disable-model-invocation: true` for workflows | 2026-11-30 (code.claude.com docs) | design |
| Dev URLs | API http://localhost:3000 · Web http://localhost:5173 · ML http://localhost:8001 | | |
| Deployed URL | _T38_ | | |

## Known issues
- K1 (Phase 1): `make check` has not been run yet (no package access in the build session). Status `[~]` on T01–T12 until it passes.
- K2: Integration tests, ESLint and full `tsc` have only been syntax-checked, not executed. Expect a few type or lint fixes on first run (ioredis stream-command typings are the most likely spot).
- K3: Idempotency (lib/idempotency.ts) stores the replayable response *after* the order transaction commits. A crash in between leaves the key "in progress" (retries get 409) until it expires after 24 h. Acceptable for now; follow-up F2.

## Questions for human
- Q1: resolved automatically: `infra/scripts/postgis-image.sh` picks the image from `uname -m`, so no answer needed.
- Q2 (T05): Create a GitHub repo (public recommended) and push, so CI runs. Commit `package-lock.json` first.

## Follow-ups
- F1: Replace the no-op `DispatchScheduler` with the BullMQ implementation (T15).
- F2: Store the idempotent response inside the same transaction as the order (K3).
- F3: Add an authorization-matrix test generated from the router table (T36), extending the 4-route sample in auth.test.ts.

## Dependencies added
| Date | Package@version | Workspace | Why | Alternatives considered |
|---|---|---|---|---|
| 2026-11-30 | express ^5.1 | server | HTTP framework (ADR-0002) | NestJS, Fastify |
| 2026-11-30 | zod ^4.4 | shared, server | Request/response validation + shared contracts | valibot (smaller community) |
| 2026-11-30 | pg ^8.16 | server | Postgres driver, plain SQL (ADR-0012) | Kysely, Prisma |
| 2026-11-30 | ioredis ^5.6 | server | Redis client with Lua `eval`, pipelines, streams | node-redis |
| 2026-11-30 | jose ^6 | server | JWT sign/verify with injectable clock | jsonwebtoken (no ESM-first, sync API) |
| 2026-11-30 | pino ^9.7 (+ pino-pretty dev) | server | Structured logs with redaction | winston |
| 2026-11-30 | helmet ^8, cors ^2, cookie-parser ^1 | server | Security headers, CORS allow-list, refresh cookie | — (standard Express middleware) |
| 2026-11-30 | prom-client ^15 | server | Prometheus metrics | OpenTelemetry (heavier; maybe later) |
| 2026-11-30 | vitest ^4.1, supertest ^7, tsx ^4.20, @vitest/coverage-v8 | dev | Tests, HTTP tests, TS runtime, coverage | jest (slower ESM support) |
| 2026-11-30 | eslint ^9, typescript-eslint ^8, prettier ^3, globals, concurrently | root dev | Lint/format, run api+worker together | — |
| 2026-11-30 | *(none)* for argon2 / uuid | server | Built-in `crypto.argon2` (Node ≥ 24.7) and a 20-line UUID v7 in lib/ids.ts | argon2, uuid packages |

## Metrics history
| Date | Task | Metric | Value | How measured | Where recorded |
|---|---|---|---|---|---|
| | | | | | |

## Log
- 2026-12-05: First run on the human's Mac: `npm install` OK (353 pkgs, 0 vulns), docker started. Prettier reformatted 43 files; fixed 1 tsc + 1 eslint error (E004). Lint and typecheck verified clean by the agent via the device shell. Tests pending (need Docker on the Mac). Follow-ups: prom-client deprecated → @prometheus-io/client; ESLint 9 out of support → ESLint 10.
- 2026-11-30: Phase 1 build (T01–T12): monorepo, Docker infra, server skeleton, shared contracts, migrations and seed, CI, auth, restaurants, orders with idempotency, restaurant lifecycle, outbox relay and stream consumers, rider shifts and location ingest. Decisions: plain `pg` instead of Kysely (ADR-0012); 4-phase plan; built-in argon2. Bugs found and fixed while building: E001–E003. Verification: see Current state. Commits are one per task, reconstructed in task order at the end of the session, so intermediate commits may not build on their own.
- 2026-11-30: Design: agent pack created (AGENTS/CLAUDE, rules, skills, docs, ADRs, evals, tasks). Decisions: food delivery; Node 26 + TS + Express 5; PostGIS + Redis GEO; Redis Streams + BullMQ; Leaflet + OSM; Python ML service with baselines; read-only copilot via OpenAI-compatible API (Gemini default); 4 web apps; deployment decided later.
