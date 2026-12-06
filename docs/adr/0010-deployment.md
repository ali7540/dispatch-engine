# ADR-0010: Deployment target

- Status: **Proposed (decide at T38)** · Date: 2026-11-30 · Deciders: human

## Context
Human chose "decide later". The code must stay deploy-ready: Dockerfiles for server (api/worker share an image), web (static build), ml; all config via env; health/ready endpoints.

## Options (to evaluate at T38 with current free-tier facts, which must be re-searched then)
| Option | Pros | Cons |
|---|---|---|
| Single VM + Docker Compose + Caddy (cloud free credits or small VPS) | Cheapest, full control, PostGIS + Redis easy | You operate it (backups, TLS via Caddy) |
| Managed PaaS (Render/Railway/Fly) + managed Postgres (with PostGIS) + managed Redis | Less ops | Free tiers sleep/limit; PostGIS availability varies; WebSockets support varies |
| Kubernetes (k3s on a VM) | Strong infra story | Time cost |

## Facts re-checked at T38 (2026-12-06; third-party summaries disagree, so verify on the provider's own pricing page before deciding)
- **Oracle Cloud Always Free (Ampere A1):** Oracle's docs still describe 4 OCPU / 24 GB, but InfoQ (July 2026) reports the Always Free allowance was cut to 2 OCPU / 12 GB from 2026-06-15 (PAYG accounts reportedly keep 4/24 at no charge), and community posts mention "out of capacity" and disabled A1 instances. Even 2 OCPU / 12 GB fits this stack (Postgres + Redis + api + worker + ML + Caddy).
- **Render:** free web services spin down after ~15 min idle (30 s+ cold start, which drops WebSockets) and free Postgres expires after 30 days; PostGIS on the free database is unconfirmed.
- **Railway / Fly.io:** no reliable always-free tier any more (trial credit / card required, per conflicting reports).
- Sources: docs.oracle.com/iaas/Content/FreeTier/resourceref.htm, infoq.com/news/2026/07/oracle-cloud-free-tier-limits, render.com/articles/platforms-with-a-real-free-tier-for-developers-in-2026, flaviocopes.com/hosting-free-tiers.

**Agent recommendation (not a decision):** option 1, a single VM with `docker-compose.prod.yml` + Caddy (automatic HTTPS). It is the only option that keeps WebSockets, PostGIS, Redis and the worker always on for free or a few dollars a month; the repo now contains everything it needs (T38). A PaaS free tier would sleep and break live tracking.

## Decision
TBD — the human chooses the platform and creates the account (👤).

## Consequences
Ready either way: `apps/server/Dockerfile` (api/worker/migrate), `apps/web/Dockerfile` (SPA + Caddy), `services/ml/Dockerfile`, `docker-compose.prod.yml` (only Caddy exposed, nightly pg_dump), runbook in `docs/RUNBOOK.md`.
