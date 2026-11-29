# ADR-0011: Simulator with live mode (real APIs) and offline compare mode (in-process discrete events)

- Status: Accepted · Date: 2026-11-30 · Deciders: human

## Context
Need (a) realistic load and demo traffic through the real system, and (b) fair, fast, reproducible NEAREST vs SMART comparisons over many simulated hours and seeds.

## Options
| Option | Pros | Cons |
|---|---|---|
| Live mode only | One code path | Real-time only (hours to simulate a day); noisy; non-deterministic |
| Offline only | Fast, deterministic | Doesn't exercise APIs, Redis, sockets, load |
| **Both, sharing world model + domain code** | Best of both | Two drivers to maintain; must keep the in-memory geo index equivalent to Redis GEOSEARCH |

## Decision
Both modes; equivalence test between in-memory grid search and Redis GEOSEARCH on fixtures; determinism test (same seed → identical metrics).

## Consequences
- Offline results measure the **algorithm**; live/load results measure the **system**. README presents them separately.

## Results
| Metric | Expected | Measured | Date |
|---|---|---|---|
| Offline: simulated 1 h dinner spike with 2k riders | < 30 s wall time | | |
