# ADR-0005: Sequential single-rider offers with atomic Redis reservation

- Status: Accepted · Date: 2026-11-30 · Deciders: human

## Context
Riders may ignore or decline. Several orders may be dispatched concurrently and target the same rider.

## Options
| Option | Pros | Cons |
|---|---|---|
| Broadcast to N riders, first accept wins | Fast fill | Rider frustration (lost races), unfair, hard to explain |
| Global batch optimisation (Hungarian / min-cost matching every few seconds) | Globally better | More complex; harder to explain per order; stretch goal |
| **Sequential offer to best candidate, TTL 20 s, atomic reservation** | Simple, explainable, fair | Slower fill when acceptance is low |

## Decision
Offer one rider at a time; reserve with `reserve-rider.lua` (status + capacity + no pending offer, sets RESERVED with TTL); DB partial unique indexes as backstop; on decline/expiry move to next candidate.

## Why
- Clear per-order explanation ("why this rider").
- Shows concurrency control at two levels (Redis atomic script + DB constraint).

## Consequences
- Offer TTL directly adds latency on declines; measured in simulator (offers per order, time to assign).
- Stretch: periodic batch matching for high-load windows (compare in simulator).
