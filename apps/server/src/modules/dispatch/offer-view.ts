// The offer as a rider sees it (API `OfferView`): restaurant, approximate drop area, payout, countdown.
// The exact drop point is only revealed after accepting (security.md → Privacy).
import type { OfferView } from '@de/shared';
import type { Pool } from 'pg';
import type { Redis } from 'ioredis';
import { haversineM } from '../../domain/geo.ts';
import { getRiderLive } from '../riders/live-state.ts';
import * as repo from './repo.ts';

export async function offerView(db: Pool, redis: Redis, offer: repo.OfferRow): Promise<OfferView | null> {
  const order = await repo.findDispatchOrder(db, offer.orderId);
  if (!order) return null;
  const live = await getRiderLive(redis, offer.riderId);
  const here = live?.lat != null && live.lng != null ? { lat: live.lat, lng: live.lng } : null;
  return {
    id: offer.id,
    orderId: offer.orderId,
    restaurant: { name: order.restaurantName, location: order.pickup },
    dropArea: {
      zoneName: order.dropZoneName,
      approxDistanceM: Math.round(haversineM(order.pickup, order.drop) / 100) * 100,
    },
    pickupDistanceM: here ? Math.round(haversineM(here, order.pickup)) : null,
    payoutPaise: offer.payoutPaise,
    isBatch: offer.isBatch,
    sentAt: offer.sentAt.toISOString(),
    expiresAt: offer.expiresAt.toISOString(),
  };
}
