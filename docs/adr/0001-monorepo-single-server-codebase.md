# ADR-0001: npm-workspaces monorepo, one server codebase with api + worker processes

- Status: Accepted · Date: 2026-11-30 · Deciders: human

## Context
Four web apps, a backend with real-time + background work, a simulator, shared types, and a Python ML service. One student builds it in ~8 weeks with a coding agent. Shared contracts between web and server avoid drift.

## Options
| Option | Pros | Cons |
|---|---|---|
| Microservices (orders, riders, dispatch as separate services) | "Looks" scalable | Huge overhead: deployments, contracts, distributed tracing; not needed to show the concepts |
| Monolith single process | Simplest | Dispatch work blocks HTTP; can't show independent scaling of workers |
| **One codebase, two entrypoints (api, worker) + separate ML service** | Shared domain code, independent scaling, simple deploys | Must keep module boundaries disciplined |

## Decision
npm workspaces: `apps/server` (entrypoints `api.ts`, `worker.ts`), `apps/web` (one Vite app with 4 role areas), `apps/simulator`, `packages/shared` (Zod contracts). `services/ml` in Python with its own venv.

## Why
- Interview story: "modular monolith with separately scalable worker tier" is realistic and defensible.
- Simulator offline mode can import the same pure domain code, so the comparison is fair.
- One web app = one auth flow, one API client, one socket client.

## Consequences
- Module boundaries enforced by folder rules + an ESLint import restriction (`domain` imports nothing with I/O).
- Revisit if a module needs a different scaling or language (e.g. dispatch in Go).
