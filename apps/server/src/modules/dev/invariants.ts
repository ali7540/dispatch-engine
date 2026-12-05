// Post-run invariant checker (SIMULATOR.md §2, NFR-1): SQL over the data a run produced.
// Each check returns violating ids; an empty list means the invariant held for the whole run.
import type { Queryable } from '../../db/pool.ts';
import { many } from '../../db/pool.ts';

export interface InvariantResult {
  id: string;
  description: string;
  violations: number;
  examples: string[];
}

interface Check {
  id: string;
  description: string;
  /** Returns example ids of violating rows; $1 = from, $2 = to. */
  sql: string;
}

const CHECKS: Check[] = [
  {
    id: 'INV-1',
    description: 'An order never had two offers open at the same time',
    sql: `SELECT DISTINCT a.order_id::text AS id
            FROM offers a JOIN offers b ON a.order_id = b.order_id AND a.id < b.id
           WHERE a.sent_at BETWEEN $1 AND $2
             AND a.sent_at < COALESCE(b.responded_at, b.expires_at)
             AND b.sent_at < COALESCE(a.responded_at, a.expires_at)
           LIMIT 20`,
  },
  {
    id: 'INV-2a',
    description: 'A rider never had two offers open at the same time',
    sql: `SELECT DISTINCT a.rider_id::text AS id
            FROM offers a JOIN offers b ON a.rider_id = b.rider_id AND a.id < b.id
           WHERE a.sent_at BETWEEN $1 AND $2
             AND a.sent_at < COALESCE(b.responded_at, b.expires_at)
             AND b.sent_at < COALESCE(a.responded_at, a.expires_at)
           LIMIT 20`,
  },
  {
    id: 'INV-2b',
    description: 'A rider never carried more orders at once than riders.max_batch',
    // At the moment each order was assigned, count the rider's other orders still in progress.
    sql: `SELECT o.id::text AS id
            FROM orders o JOIN riders r ON r.id = o.assigned_rider_id
           WHERE o.assigned_at BETWEEN $1 AND $2
             AND 1 + (SELECT count(*) FROM orders p
                       WHERE p.assigned_rider_id = o.assigned_rider_id AND p.id <> o.id
                         AND p.assigned_at <= o.assigned_at
                         AND COALESCE(p.delivered_at, p.cancelled_at, 'infinity') > o.assigned_at) > r.max_batch
           LIMIT 20`,
  },
  {
    id: 'INV-3',
    description: 'An order was never assigned twice without being released in between',
    sql: `SELECT DISTINCT aggregate_id::text AS id FROM (
            SELECT aggregate_id, type, LAG(type) OVER (PARTITION BY aggregate_id ORDER BY seq) AS prev
              FROM order_events
             WHERE aggregate_type = 'order' AND type IN ('order.assigned', 'order.dispatching')
               AND created_at BETWEEN $1 AND $2
          ) e WHERE type = 'order.assigned' AND prev = 'order.assigned'
          LIMIT 20`,
  },
  {
    id: 'INV-7',
    description: 'Nothing was picked up before the food was ready, or delivered before pickup',
    sql: `SELECT id::text AS id FROM orders
           WHERE placed_at BETWEEN $1 AND $2
             AND ((picked_up_at IS NOT NULL AND (food_ready_at IS NULL OR food_ready_at > picked_up_at))
               OR (delivered_at IS NOT NULL AND (picked_up_at IS NULL OR picked_up_at > delivered_at)))
           LIMIT 20`,
  },
  {
    id: 'LIVE-1',
    description:
      'No order was left in DISPATCHING for > 2 min with no open offer and no new attempt (dispatch loop alive)',
    // Retries (decline, expiry, no candidates every 15 s) each write a decision row, so a recent decision means
    // the loop is alive. Checked as of the end of the run ($2), e.g. after the worker was killed and restarted.
    sql: `SELECT o.id::text AS id FROM orders o
           WHERE o.status = 'DISPATCHING' AND o.placed_at BETWEEN $1 AND $2
             AND NOT EXISTS (SELECT 1 FROM offers f WHERE f.order_id = o.id AND f.status = 'PENDING')
             AND COALESCE((SELECT max(d.decided_at) FROM dispatch_decisions d WHERE d.order_id = o.id), o.dispatching_at)
                 < $2::timestamptz - interval '2 minutes'
           LIMIT 20`,
  },
  {
    id: 'INV-9',
    description: 'Every offer points at a recorded dispatch decision',
    sql: `SELECT id::text AS id FROM offers WHERE sent_at BETWEEN $1 AND $2 AND decision_id IS NULL LIMIT 20`,
  },
];

export async function checkInvariants(db: Queryable, from: Date, to: Date): Promise<InvariantResult[]> {
  const out: InvariantResult[] = [];
  for (const c of CHECKS) {
    const rows = await many<{ id: string }>(db, c.sql, [from, to]);
    out.push({
      id: c.id,
      description: c.description,
      violations: rows.length,
      examples: rows.slice(0, 5).map((r) => r.id),
    });
  }
  return out;
}

export const allPassed = (results: readonly InvariantResult[]): boolean => results.every((r) => r.violations === 0);
