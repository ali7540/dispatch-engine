# ADR-0012: Plain `pg` + parameterised SQL in repo files instead of Kysely

- Status: Accepted · Date: 2026-11-30 · Deciders: agent (human delegated decisions)

## Context
The human asked for code that is easy to understand and modify. Kysely adds a type layer that needs generated or hand-maintained DB types, and PostGIS functions need raw `sql` fragments anyway.

## Options
| Option | Pros | Cons |
|---|---|---|
| Kysely | Typed queries | Extra abstraction, codegen step, PostGIS still raw SQL |
| Prisma/Drizzle | Popular | Weak PostGIS support / heavy tooling |
| **`pg` + SQL strings in `repo.ts`, rows mapped to typed objects** | Readable SQL you can paste into psql, no codegen, full PostGIS | Types written by hand per repo; typos caught by integration tests, not the compiler |

## Decision
`pg` Pool; `Queryable` type (pool or client) passed to every repo function; `withTx(pool, fn)` helper; migrations are plain `.sql` files applied by a ~60-line runner.

## Consequences
- Every repo function has an integration test (catches SQL typos).
- Security rule: values only via `$n` parameters (see security.md).
