// Rider task flow after assignment (T17): arrived at restaurant → picked up → delivered,
// enforced by geofences against the rider's last FRESH GPS ping (INV-7). Plus tasks list and earnings.
import type { RiderTask } from '@de/shared';
import type { AppDeps } from '../../deps.ts';
import { many, one, withTx } from '../../db/pool.ts';
import { GPS_STALE_SEC } from '../../domain/dispatch/config.ts';
import { haversineM } from '../../domain/geo.ts';
import type { OrderAction } from '../../domain/order-state.ts';
import { notFound } from '../../lib/errors.ts';
import * as etaRepo from '../eta/repo.ts';
import * as orders from '../orders/repo.ts';
import { applyOrderTransition } from '../orders/transition.ts';
import { completeTask } from '../riders/live-ops.ts';
import { getRiderLive } from '../riders/live-state.ts';

type TaskAction = Extract<OrderAction, 'arrivedPickup' | 'pickedUp' | 'delivered'>;
const TIMESTAMP: Record<TaskAction, 'atPickupAt' | 'pickedUpAt' | 'deliveredAt'> = {
  arrivedPickup: 'atPickupAt',
  pickedUp: 'pickedUpAt',
  delivered: 'deliveredAt',
};
const IST_OFFSET_MS = 5.5 * 3600 * 1000;

export function createDeliveryService(deps: AppDeps) {
  const { db, redis, clock } = deps;

  async function assignedOrder(riderId: string, orderId: string) {
    const o = await orders.findOrder(db, orderId);
    if (!o || o.assignedRiderId !== riderId) throw notFound('Order');
    return o;
  }

  return {
    async act(riderId: string, orderId: string, action: TaskAction, requestId: string | null) {
      const order = await assignedOrder(riderId, orderId);
      const now = clock.now();
      const live = await getRiderLive(redis, riderId);
      const fresh =
        live?.lat != null &&
        live.lng != null &&
        live.lastPingAt != null &&
        now.getTime() - live.lastPingAt <= GPS_STALE_SEC * 1000;
      const here = fresh ? { lat: live!.lat!, lng: live!.lng! } : null;
      await withTx(db, async (tx) => {
        await applyOrderTransition(tx, order, action, {
          actor: 'rider',
          userId: riderId,
          requestId,
          now,
          patch: { [TIMESTAMP[action]]: now },
          payload: { riderId },
          ...(here
            ? { distanceToPickupM: haversineM(here, order.pickup), distanceToDropM: haversineM(here, order.drop) }
            : {}),
        });
        if (action === 'arrivedPickup') await etaRepo.fillActual(tx, orderId, riderId, now); // T31 online ETA
      });
      if (action === 'delivered') await completeTask(redis, riderId, now.getTime());
      return (await orders.findOrder(db, orderId))!;
    },

    async tasks(riderId: string): Promise<RiderTask[]> {
      const rows = await many<{ id: string }>(
        db,
        `SELECT id FROM orders WHERE assigned_rider_id = $1 AND status IN ('ASSIGNED','AT_PICKUP','PICKED_UP') ORDER BY assigned_at`,
        [riderId],
      );
      const out: RiderTask[] = [];
      for (const { id } of rows) {
        const o = (await orders.findOrder(db, id))!;
        out.push({
          orderId: o.id,
          status: o.status,
          nextAction: o.status === 'ASSIGNED' ? 'ARRIVE_PICKUP' : o.status === 'AT_PICKUP' ? 'PICK_UP' : 'DELIVER',
          restaurant: { name: o.restaurantName, location: o.pickup },
          drop: o.drop,
          dropAddress: o.dropAddress,
          foodReady: o.foodReadyAt !== null,
          payoutPaise: o.riderPayoutPaise,
        });
      }
      return out;
    },

    /** Deliveries and payout for one IST calendar day (default: today). */
    async earnings(riderId: string, date?: string) {
      const now = clock.now();
      const day = date ?? new Date(now.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
      const from = new Date(Date.parse(`${day}T00:00:00Z`) - IST_OFFSET_MS);
      const to = new Date(from.getTime() + 86_400_000);
      const r = await one<{ deliveries: number; payout: number; online: number }>(
        db,
        `SELECT
           (SELECT count(*)::int FROM orders WHERE assigned_rider_id = $1 AND status = 'DELIVERED' AND delivered_at >= $2 AND delivered_at < $3) AS deliveries,
           (SELECT COALESCE(sum(rider_payout_paise), 0)::int FROM orders WHERE assigned_rider_id = $1 AND status = 'DELIVERED' AND delivered_at >= $2 AND delivered_at < $3) AS payout,
           (SELECT COALESCE(sum(EXTRACT(EPOCH FROM (LEAST(COALESCE(ended_at, $4), $3) - GREATEST(started_at, $2)))), 0)::int
              FROM rider_shifts WHERE rider_id = $1 AND started_at < $3 AND COALESCE(ended_at, $4) > $2) AS online`,
        [riderId, from, to, now],
      );
      return { date: day, deliveries: r!.deliveries, payoutPaise: r!.payout, onlineSec: Math.max(0, r!.online) };
    },
  };
}
