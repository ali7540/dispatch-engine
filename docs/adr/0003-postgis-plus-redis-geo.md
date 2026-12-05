# ADR-0003: PostgreSQL + PostGIS as source of truth, Redis GEO for live rider positions

- Status: Accepted · Date: 2026-11-30 · Deciders: human

## Context
10k riders ping every 4 s (2.5k writes/s). Dispatch needs "riders within R metres of X" in a few ms. Orders, offers and decisions need transactions and durable history. Zones need polygon containment.

## Options
| Option | Pros | Cons |
|---|---|---|
| PostGIS only | One store, transactions | 2.5k row updates/s on hot rows + GIST index churn; slower nearest queries |
| Redis only | Fast | No transactions/history; poor for analytics |
| MongoDB 2dsphere + Redis | Flexible docs | Weaker relational integrity for orders/offers |
| **PostGIS (truth) + Redis GEO/hashes (live)** | Each store does what it's good at | Two stores to keep consistent |

## Decision
Postgres 17 + PostGIS 3.5 for durable entities and zones; Redis GEO + hashes for live rider state; Postgres wins on conflict; `rebuildRiderState()` reconstructs Redis from Postgres.

## Why
- Matches how real dispatch systems separate hot location state from durable records.
- Gives good interview material: consistency between stores, repair, atomic Lua scripts.

## Consequences
- Drift check job + tests for rebuild.
- **Docker image on Apple Silicon:** official `postgis/postgis:17-3.5` is amd64-only. On arm64 Macs use the multi-arch `imresamu/postgis:17-3.5` (maintained by a docker-postgis maintainer; verify tag exists at T01) or run the official image with `platform: linux/amd64` (slower, emulated). T01 records the choice in PROGRESS.md (👤 confirm machine architecture).

## Results
| Metric | Expected | Measured | Date |
|---|---|---|---|
| GEOSEARCH 50 nearest among 10k riders p95 | ≤ 5 ms | not isolated; included in the dispatch figure below (p50 5.3 ms end to end) | 2026-12-06 |
| Dispatch decision p95 | ≤ 150 ms | **49 ms** with 10,000 riders online (p50 5.3, p99 429 ms under laptop overload) | 2026-12-06 |
