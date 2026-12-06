// Hands back everything a rider holds when they leave unexpectedly: the GPS sweeper (rider went silent) and ops
// suspension (T36) share it, so both follow DISPATCH_ENGINE §9:
//   pending offer → withdrawn and the order re-dispatched;
//   ASSIGNED orders → re-dispatched without this rider;
//   AT_PICKUP → re-dispatched for a suspension (an ops decision, audited as a reassign); for a silent rider ops
//     get an alert, since the rider may just be in a GPS dead spot at the restaurant;
//   PICKED_UP → critical alert only: the food is in the bag and a human must handle it.
import type { AppDeps } from '../../deps.ts';
import { many } from '../../db/pool.ts';
import type { DispatchEngine } from './engine.ts';
import * as repo from './repo.ts';

export type LeaveCause =
  { kind: 'GPS_LOST' } | { kind: 'SUSPENDED'; opsUserId: string; reason: string; requestId: string | null };

export interface ReleasedWork {
  offerWithdrawn: boolean;
  redispatchedOrderIds: string[];
  alertedOrderIds: string[];
}

export async function releaseRiderWork(
  deps: AppDeps,
  engine: DispatchEngine,
  riderId: string,
  cause: LeaveCause,
): Promise<ReleasedWork> {
  const out: ReleasedWork = { offerWithdrawn: false, redispatchedOrderIds: [], alertedOrderIds: [] };
  const offer = await repo.pendingOfferForRider(deps.db, riderId);
  if (offer) {
    await engine.expireNow(offer.id, cause.kind === 'SUSPENDED' ? 'RIDER_SUSPENDED' : 'RIDER_OFFLINE');
    out.offerWithdrawn = true;
  }
  const active = await many<{ id: string; status: string }>(
    deps.db,
    `SELECT id, status FROM orders WHERE assigned_rider_id = $1 AND status IN ('ASSIGNED','AT_PICKUP','PICKED_UP')`,
    [riderId],
  );
  for (const o of active) {
    if (o.status === 'ASSIGNED') {
      await engine.riderLost(o.id, riderId, cause.kind);
      out.redispatchedOrderIds.push(o.id);
    } else if (o.status === 'AT_PICKUP' && cause.kind === 'SUSPENDED') {
      await engine.reassignByOps(o.id, cause.opsUserId, `Rider suspended: ${cause.reason}`, cause.requestId);
      out.redispatchedOrderIds.push(o.id);
    } else {
      await repo.insertAlert(deps.db, {
        type: 'RIDER_OFFLINE_WITH_FOOD',
        severity: 'critical',
        orderId: o.id,
        riderId,
        message:
          cause.kind === 'SUSPENDED'
            ? `Rider was suspended while order is ${o.status}`
            : `Rider stopped sending GPS while order is ${o.status}`,
        at: deps.clock.now(),
      });
      out.alertedOrderIds.push(o.id);
    }
  }
  return out;
}
