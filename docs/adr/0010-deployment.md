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

## Decision
TBD at T38.

## Consequences
Until then: CI builds images; `docker compose -f docker-compose.prod.yml` documented locally.
