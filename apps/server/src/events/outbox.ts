// Transactional outbox (ADR-0004): every state change inserts an event row IN THE SAME TRANSACTION.
// The relay (events/relay.ts) later publishes unpublished rows to Redis Streams.
import type { AggregateType, DomainEventType } from '@de/shared';
import type { Queryable } from '../db/pool.ts';
import { many } from '../db/pool.ts';
import { uuidv7 } from '../lib/ids.ts';

export interface NewEvent {
  aggregateType: AggregateType;
  aggregateId: string;
  type: DomainEventType;
  payload?: Record<string, unknown>;
  actorUserId?: string | null;
  requestId?: string | null;
  at: Date;
}

export interface EventRow {
  id: string;
  aggregateType: AggregateType;
  aggregateId: string;
  type: DomainEventType;
  payload: Record<string, unknown>;
  actorUserId: string | null;
  requestId: string | null;
  createdAt: Date;
}

/** Insert one event. Pass the transaction client (`tx`), never the pool, when changing state. */
export async function insertEvent(tx: Queryable, e: NewEvent): Promise<string> {
  const id = uuidv7(e.at.getTime());
  await tx.query(
    `INSERT INTO order_events (id, aggregate_type, aggregate_id, type, payload, actor_user_id, request_id, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      id,
      e.aggregateType,
      e.aggregateId,
      e.type,
      JSON.stringify(e.payload ?? {}),
      e.actorUserId ?? null,
      e.requestId ?? null,
      e.at,
    ],
  );
  return id;
}

type RawEvent = {
  id: string;
  aggregate_type: AggregateType;
  aggregate_id: string;
  type: DomainEventType;
  payload: Record<string, unknown>;
  actor_user_id: string | null;
  request_id: string | null;
  created_at: Date;
};
export const mapEvent = (r: RawEvent): EventRow => ({
  id: r.id,
  aggregateType: r.aggregate_type,
  aggregateId: r.aggregate_id,
  type: r.type,
  payload: r.payload,
  actorUserId: r.actor_user_id,
  requestId: r.request_id,
  createdAt: r.created_at,
});

/** Timeline of an aggregate (oldest first) — used by order detail pages and tests. */
export async function eventsFor(db: Queryable, aggregateId: string): Promise<EventRow[]> {
  const rows = await many<RawEvent>(
    db,
    `SELECT id, aggregate_type, aggregate_id, type, payload, actor_user_id, request_id, created_at
       FROM order_events WHERE aggregate_id = $1 ORDER BY seq`,
    [aggregateId],
  );
  return rows.map(mapEvent);
}
