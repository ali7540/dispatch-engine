# ADR-0002: Express 5 for the HTTP layer

- Status: Accepted · Date: 2026-11-30 · Deciders: human

## Context
Human chose Express over NestJS/Fastify for familiarity. Express 5 is the current `latest` on npm with native async error handling; Express 4 is in maintenance with EOL no sooner than Oct 2026.

## Options
| Option | Pros | Cons |
|---|---|---|
| **Express 5** | Familiar, huge ecosystem, async errors propagate | Less structure; we must impose layering ourselves |
| NestJS | Structure, DI | More concepts to learn; human preferred Express |
| Fastify | Faster, schema-first | Less familiar |

## Decision
Express 5 + our own light DI (`buildApp(deps)`), Zod validation middleware, central error handler.

## Why
- Human familiarity → faster reviews and better interview explanations.
- Throughput is not limited by Express at our scale (location ingest is Redis-bound); measured in load tests.

## Consequences
- Path syntax follows path-to-regexp v8 (named wildcards) in Express 5; the agent must not copy Express 4 snippets blindly.
- Layering rules in `.claude/rules/backend.md` replace framework structure.

## Results
| Metric | Expected | Measured | Date |
|---|---|---|---|
| Location ingest p95 at 2.5k req/s | ≤ 50 ms | **Missed** on an 8 GB laptop: 239 ms p95 at 1,450 req/s sustained (0 errors); bottleneck = memory pressure + one event loop, not Express (`reports/load-2026-12-06.md`) | 2026-12-06 |
