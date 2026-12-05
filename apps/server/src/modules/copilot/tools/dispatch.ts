// get_dispatch_decision: the stored decision record with first names (DISPATCH_ENGINE §5.3).
import { z } from 'zod';
import { many, one } from '../../../db/pool.ts';
import { iso, tool } from './types.ts';

interface Candidate {
  rank: number;
  riderId: string;
  distanceM: number;
  etaPickupSec: number;
  riderWaitSec: number;
  foodWaitSec: number;
  pAccept: number;
  gpsAgeSec: number;
  activeOrders: number;
  idleMinutes: number;
  isBatch: boolean;
  terms: Record<string, number>;
  cost: number;
}

export const getDispatchDecision = tool({
  name: 'get_dispatch_decision',
  description:
    'Dispatch decision for an order (latest attempt unless attemptNo is given): strategy, weights, chosen rider and up to 10 candidates with distance, ETA, rider wait, food wait, acceptance probability, GPS age, load, cost terms and total cost. Lower cost wins.',
  args: z.strictObject({ orderId: z.uuid(), attemptNo: z.number().int().min(1).max(20).optional() }),
  async run(ctx, { orderId, attemptNo }) {
    const d = await one<{
      attempt_no: number;
      strategy: string;
      decided_at: Date;
      latency_ms: number;
      radius_m: number;
      candidates_considered: number;
      chosen_rider_id: string | null;
      outcome: string;
      weights: Record<string, number>;
      model_versions: Record<string, string>;
      candidates: Candidate[];
      attempts: number;
    }>(
      ctx.db,
      `SELECT *, (SELECT count(*)::int FROM copilot_dispatch_decisions x WHERE x.order_id = $1) AS attempts
         FROM copilot_dispatch_decisions
        WHERE order_id = $1 AND ($2::int IS NULL OR attempt_no = $2)
        ORDER BY attempt_no DESC, decided_at DESC LIMIT 1`,
      [orderId, attemptNo ?? null],
    );
    if (!d) return { found: false, orderId, message: 'No dispatch decision found for this order' };
    const ids = d.candidates.map((c) => c.riderId);
    const names = new Map(
      (
        await many<{ id: string; first_name: string }>(
          ctx.db,
          `SELECT id, first_name FROM copilot_riders WHERE id = ANY($1::uuid[])`,
          [ids],
        )
      ).map((r) => [r.id, r.first_name]),
    );
    return {
      found: true,
      orderId,
      attemptNo: d.attempt_no,
      totalAttempts: d.attempts,
      strategy: d.strategy,
      outcome: d.outcome,
      decidedAt: iso(d.decided_at),
      latencyMs: d.latency_ms,
      searchRadiusM: d.radius_m,
      candidatesConsidered: d.candidates_considered,
      chosenRider: d.chosen_rider_id
        ? { id: d.chosen_rider_id, firstName: names.get(d.chosen_rider_id) ?? null }
        : null,
      weights: d.weights,
      modelVersions: d.model_versions,
      candidates: d.candidates.map((c) => ({
        rank: c.rank,
        riderId: c.riderId,
        firstName: names.get(c.riderId) ?? null,
        distanceM: c.distanceM,
        etaPickupSec: c.etaPickupSec,
        riderWaitSec: c.riderWaitSec,
        foodWaitSec: c.foodWaitSec,
        pAccept: c.pAccept,
        gpsAgeSec: c.gpsAgeSec,
        activeOrders: c.activeOrders,
        idleMinutes: c.idleMinutes,
        terms: c.terms,
        cost: c.cost,
      })),
    };
  },
});
