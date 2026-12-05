# ADR-0004: Transactional outbox → Redis Streams for events; BullMQ for delayed jobs

- Status: Accepted · Date: 2026-11-30 · Deciders: human

## Context
State changes in Postgres must reliably trigger side effects (socket pushes, dispatch, analytics) even if a process crashes between commit and publish. Offers need precise delayed expiry; dispatch needs a delayed start at `dispatch_at`.

## Options
| Option | Pros | Cons |
|---|---|---|
| Publish directly after commit | Simple | Lost events on crash (dual-write problem) |
| Kafka | Industry standard log | Heavy to run locally; human chose Redis |
| **Outbox table + relay → Redis Streams (consumer groups); BullMQ delayed jobs** | Reliable, uses existing Redis | At-least-once delivery → consumers must be idempotent |

## Decision
`order_events` outbox written in the same transaction; relay job publishes unpublished rows to `de:stream:*` and marks `published_at`; consumers in groups with ack/retry/DLQ and `event_id` dedupe. BullMQ (v6) for `dispatch-trigger`, `offer-expiry`, `rider-sweeper`, `outbox-relay`, `ml-refresh` with deterministic job ids.

## Why
- Solves the dual-write problem explicitly, a classic interview topic.
- One infrastructure dependency (Redis) for streams, queues, GEO, sockets, rate limits.

## Consequences
- At-least-once → every consumer idempotent (tested by delivering the same event twice).
- Relay latency adds ~50–200 ms; measured. Revisit with Kafka/Redpanda if multi-region or replay-heavy analytics are needed.

## Results
| Metric | Expected | Measured | Date |
|---|---|---|---|
| Commit → socket push p95 | ≤ 300 ms | | |
| Events lost in kill-worker test | 0 | **0** (DEMO-4 live runs: all invariants incl. LIVE-1 green after killing the worker) | 2026-12-05 |
