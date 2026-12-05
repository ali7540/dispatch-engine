// Redis ↔ Postgres reconciler for rider live state (REVIEW_T13-T22 finding 2).
// Postgres is the truth for orders and offers; Redis holds the fast copy used by dispatch (INV-2).
// They are updated in two steps, so a crash in between can leave Redis wrong. Every 60 s the worker
// compares the two for on-shift riders and rebuilds any rider that disagreed on TWO consecutive checks:
// a single mismatch is normal while a dispatch attempt is between its Redis reservation and its DB commit.
import type { AppDeps } from '../deps.ts';
import { many } from '../db/pool.ts';
import { rebuildRiderState } from '../modules/riders/live-ops.ts';
import { keys } from '../redis/keys.ts';

export const RECONCILE_INTERVAL_MS = 60_000;

interface Truth {
  id: string;
  active_orders: number;
  pending_offer_id: string | null;
}

export function createReconciler(deps: AppDeps) {
  let suspects = new Set<string>();

  /** One pass. Returns the riders that were rebuilt. */
  return async function reconcile(): Promise<string[]> {
    const now = deps.clock.now();
    const truth = await many<Truth>(
      deps.db,
      `SELECT r.id,
              (SELECT count(*)::int FROM orders o
                WHERE o.assigned_rider_id = r.id AND o.status IN ('ASSIGNED','AT_PICKUP','PICKED_UP')) AS active_orders,
              (SELECT f.id FROM offers f WHERE f.rider_id = r.id AND f.status = 'PENDING' AND f.expires_at > $1) AS pending_offer_id
         FROM riders r JOIN rider_shifts s ON s.rider_id = r.id AND s.ended_at IS NULL`,
      [now],
    );
    if (truth.length === 0) {
      suspects = new Set();
      return [];
    }
    const pipe = deps.redis.pipeline();
    for (const t of truth) pipe.hmget(keys.rider(t.id), 'active_orders', 'pending_offer_id');
    const live = (await pipe.exec()) ?? [];

    const drifted = new Set<string>();
    for (const [i, t] of truth.entries()) {
      const [active, pending] = (live[i]?.[1] ?? []) as (string | null)[];
      const sameActive = Number(active ?? 0) === t.active_orders;
      const samePending = (pending ?? '') === (t.pending_offer_id ?? '');
      if (!sameActive || !samePending) drifted.add(t.id);
    }
    const confirmed = [...drifted].filter((id) => suspects.has(id));
    suspects = drifted;
    if (confirmed.length) {
      await rebuildRiderState(deps.db, deps.redis, now.getTime(), confirmed);
      deps.metrics.riderStateRepairs.inc(confirmed.length);
      deps.logger.warn({ riderIds: confirmed }, 'state_drift: rebuilt rider live state from Postgres');
    }
    return confirmed;
  };
}
