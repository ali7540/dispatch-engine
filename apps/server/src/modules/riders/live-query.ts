// Live riders inside a map box, straight from Redis (GEO index + rider hashes). Used by the ops map snapshot
// (realtime/notifier.ts) and GET /ops/riders (T36), so both show the same riders.
import type { Redis } from 'ioredis';
import type { RiderLiveStatus } from '@de/shared';
import { haversineM } from '../../domain/geo.ts';
import { keys } from '../../redis/keys.ts';

export interface Box {
  minLng: number;
  minLat: number;
  maxLng: number;
  maxLat: number;
}

export interface LiveRiderInBox {
  id: string;
  lat: number;
  lng: number;
  status: RiderLiveStatus;
  lastPingAt: number | null;
  activeOrders: number;
}

export async function ridersInBox(redis: Redis, box: Box, max: number): Promise<LiveRiderInBox[]> {
  const center = { lng: (box.minLng + box.maxLng) / 2, lat: (box.minLat + box.maxLat) / 2 };
  const widthM = haversineM({ lat: center.lat, lng: box.minLng }, { lat: center.lat, lng: box.maxLng });
  const heightM = haversineM({ lat: box.minLat, lng: center.lng }, { lat: box.maxLat, lng: center.lng });
  const found = (await redis.call(
    'GEOSEARCH',
    keys.ridersGeo(),
    'FROMLONLAT',
    center.lng,
    center.lat,
    'BYBOX',
    Math.ceil(widthM),
    Math.ceil(heightM),
    'm',
    'COUNT',
    max,
    'WITHCOORD',
  )) as [string, [string, string]][];
  const pipe = redis.pipeline();
  for (const [id] of found) pipe.hmget(keys.rider(id), 'status', 'last_ping_at', 'active_orders');
  const fields = (await pipe.exec()) ?? [];
  return found.map(([id, [lng, lat]], i) => {
    const [status, lastPing, active] = (fields[i]?.[1] as (string | null)[] | undefined) ?? [];
    return {
      id,
      lat: Number(lat),
      lng: Number(lng),
      status: (status as RiderLiveStatus | null) ?? 'OFFLINE',
      lastPingAt: lastPing ? Number(lastPing) : null,
      activeOrders: Number(active ?? 0),
    };
  });
}
