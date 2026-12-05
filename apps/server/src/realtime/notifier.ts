// Turns committed domain events (Redis Streams, via the outbox) into Socket.IO messages.
// Runs in the API process (where the sockets are). With several API instances they share one consumer
// group per stream, and the Redis adapter delivers each emit to whichever instance holds the socket.
import { hostname } from 'node:os';
import type { Server } from 'socket.io';
import { SOCKET_EVENTS } from '@de/shared';
import type { AppDeps } from '../deps.ts';
import { many } from '../db/pool.ts';
import { startConsumer, type StreamMessage } from '../events/consumer.ts';
import { haversineM } from '../domain/geo.ts';
import { heuristicEtaSec, istHourOf, speedFor } from '../domain/dispatch/estimates.ts';
import { toAlertView } from '../modules/analytics/service.ts';
import { findOrder } from '../modules/orders/repo.ts';
import { presentOrder } from '../modules/orders/presenter.ts';
import { findOffer } from '../modules/dispatch/repo.ts';
import { offerView } from '../modules/dispatch/offer-view.ts';
import { keys } from '../redis/keys.ts';
import { rooms, type SocketData } from './gateway.ts';

/** Customer tracking updates at most every 2 s per order (API §10). */
export const TRACKING_THROTTLE_MS = 2000;
/** Ops map snapshot cadence and size cap. */
export const OPS_SNAPSHOT_MS = 1000;
/** New alerts are written by the worker; the API looks for them this often and pushes `ops:alert` (T28). */
export const ALERT_RELAY_MS = 5000;
export const OPS_SNAPSHOT_MAX = 5000;

/** `previousRiderId` (ops reassign) or `riderId` (rider lost) from an order event's JSON payload. */
function previousRiderOf(payload: string | undefined): string | null {
  if (!payload) return null;
  try {
    const p = JSON.parse(payload) as { previousRiderId?: unknown; riderId?: unknown };
    const id = p.previousRiderId ?? p.riderId;
    return typeof id === 'string' ? id : null;
  } catch {
    return null;
  }
}

export function createNotifier(io: Server, deps: AppDeps) {
  const { db, redis, metrics } = deps;
  const emit = (room: string, event: string, payload: unknown) => {
    io.to(room).emit(event, payload);
    metrics.socketEmits.inc({ event });
  };

  async function onOrderEvent(msg: StreamMessage): Promise<void> {
    const orderId = msg.fields['aggregateId'];
    if (!orderId) return;
    const order = await findOrder(db, orderId);
    if (!order) return;
    const status = { orderId, status: order.status, at: msg.fields['at'], version: order.version };
    emit(rooms.order(orderId), SOCKET_EVENTS.orderStatus, status);
    emit(rooms.ops(), SOCKET_EVENTS.opsOrderUpdated, { orderId, status: order.status, zoneId: order.pickupZoneId });
    if (msg.fields['type'] === 'order.placed') {
      emit(rooms.restaurant(order.restaurantId), SOCKET_EVENTS.restaurantNewOrder, presentOrder(order, 'restaurant'));
    } else {
      emit(rooms.restaurant(order.restaurantId), SOCKET_EVENTS.orderStatus, status);
    }
    if (order.assignedRiderId)
      emit(rooms.rider(order.assignedRiderId), SOCKET_EVENTS.riderTaskUpdated, { orderId, status: order.status });
    // Taken away from a rider (ops reassign / rider lost): tell that rider too, so the task leaves their screen
    // at once (REVIEW_T23-T29 finding 1, ERRORS E015).
    const previous = previousRiderOf(msg.fields['payload']);
    if (previous && previous !== order.assignedRiderId)
      emit(rooms.rider(previous), SOCKET_EVENTS.riderTaskUpdated, { orderId, status: order.status });
  }

  async function onOfferEvent(msg: StreamMessage): Promise<void> {
    const offerId = msg.fields['aggregateId'];
    if (!offerId) return;
    const offer = await findOffer(db, offerId);
    if (!offer) return;
    if (msg.fields['type'] === 'offer.sent' && offer.status === 'PENDING') {
      const view = await offerView(db, redis, offer);
      if (view) emit(rooms.rider(offer.riderId), SOCKET_EVENTS.riderOffer, view);
    } else if (msg.fields['type'] === 'offer.cancelled' || msg.fields['type'] === 'offer.expired') {
      emit(rooms.rider(offer.riderId), SOCKET_EVENTS.riderOfferCancelled, {
        offerId,
        reason: offer.declineReason ?? offer.status,
      });
    }
  }

  // Customer tracking: only while the order is between ASSIGNED and PICKED_UP (privacy rule).
  const lastSent = new Map<string, number>();
  async function onLocation(msg: StreamMessage): Promise<void> {
    const riderId = msg.fields['riderId'];
    if (!riderId) return;
    // Only riders carrying orders have anyone to stream to; skip the DB for the rest (R2 finding 3).
    if ((await redis.hget(keys.rider(riderId), 'status')) !== 'BUSY') return;
    const active = await many<{
      id: string;
      status: string;
      pickup_lat: number;
      pickup_lng: number;
      drop_lat: number;
      drop_lng: number;
    }>(
      db,
      `SELECT id, status, ST_Y(pickup_location::geometry) AS pickup_lat, ST_X(pickup_location::geometry) AS pickup_lng,
              ST_Y(drop_location::geometry) AS drop_lat, ST_X(drop_location::geometry) AS drop_lng
         FROM orders WHERE assigned_rider_id = $1 AND status IN ('ASSIGNED','AT_PICKUP','PICKED_UP')`,
      [riderId],
    );
    const here = { lat: Number(msg.fields['lat']), lng: Number(msg.fields['lng']) };
    const nowMs = deps.clock.now().getTime();
    for (const o of active) {
      if (nowMs - (lastSent.get(o.id) ?? 0) < TRACKING_THROTTLE_MS) continue;
      lastSent.set(o.id, nowMs);
      const next =
        o.status === 'PICKED_UP' ? { lat: o.drop_lat, lng: o.drop_lng } : { lat: o.pickup_lat, lng: o.pickup_lng };
      emit(rooms.order(o.id), SOCKET_EVENTS.orderRiderLocation, {
        orderId: o.id,
        lat: here.lat,
        lng: here.lng,
        // Same hour-of-day speed as the engine and the tracking endpoint (REVIEW_T13-T22 finding 7).
        etaToNextStopSec: heuristicEtaSec(here, next, speedFor(istHourOf(deps.clock.now()))),
        distanceToNextStopM: Math.round(haversineM(here, next)),
        at: new Date(Number(msg.fields['recordedAt'])).toISOString(),
      });
    }
  }

  /** Ops map: every second, each ops socket gets the riders inside its viewport. */
  async function opsSnapshotTick(): Promise<void> {
    // Forget throttle entries for orders that stopped moving long ago (delivered/cancelled), so the map stays small.
    const cutoff = deps.clock.now().getTime() - 10 * 60_000;
    for (const [orderId, at] of lastSent) if (at < cutoff) lastSent.delete(orderId);
    const sockets = await io.in(rooms.ops()).fetchSockets();
    for (const s of sockets) {
      const vp = (s.data as SocketData).viewport;
      if (!vp) continue;
      const [minLng, minLat, maxLng, maxLat] = vp;
      const center = { lng: (minLng + maxLng) / 2, lat: (minLat + maxLat) / 2 };
      const widthM = haversineM({ lat: center.lat, lng: minLng }, { lat: center.lat, lng: maxLng });
      const heightM = haversineM({ lat: minLat, lng: center.lng }, { lat: maxLat, lng: center.lng });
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
        OPS_SNAPSHOT_MAX,
        'WITHCOORD',
      )) as [string, [string, string]][];
      const pipe = redis.pipeline();
      for (const [id] of found) pipe.hget(keys.rider(id), 'status');
      const statuses = (await pipe.exec()) ?? [];
      s.emit(SOCKET_EVENTS.opsRidersSnapshot, {
        at: deps.clock.now().toISOString(),
        riders: found.map(([id, [lng, lat]], i) => ({
          id,
          lat: Number(lat),
          lng: Number(lng),
          status: (statuses[i]?.[1] as string) ?? 'OFFLINE',
        })),
      });
      metrics.socketEmits.inc({ event: SOCKET_EVENTS.opsRidersSnapshot });
    }
  }

  /** Alerts newer than the last one pushed go to the ops room (oldest first). Starts from "now", no backfill. */
  let alertsSince = deps.clock.now();
  let alertsSinceId = '00000000-0000-0000-0000-000000000000';
  async function alertsTick(): Promise<number> {
    const rows = await many<Parameters<typeof toAlertView>[0]>(
      db,
      `SELECT id, type, severity, order_id, rider_id, message, created_at, resolved_at FROM alerts
        WHERE (created_at, id) > ($1::timestamptz, $2::uuid) ORDER BY created_at, id LIMIT 50`,
      [alertsSince, alertsSinceId],
    );
    for (const a of rows) emit(rooms.ops(), SOCKET_EVENTS.opsAlert, toAlertView(a));
    const last = rows.at(-1);
    if (last) {
      alertsSince = last.created_at;
      alertsSinceId = last.id;
    }
    return rows.length;
  }

  return {
    alertsTick,
    onOrderEvent,
    onOfferEvent,
    onLocation,
    opsSnapshotTick,
    /** Start consumers + the ops ticker. Returns stop(). */
    start(): () => Promise<void> {
      const consumerId = `${hostname()}-${process.pid}`;
      const stops = [
        startConsumer(
          redis,
          { name: 'socket-orders', stream: keys.stream('orders'), consumerId, handler: onOrderEvent },
          deps.logger,
          metrics,
        ),
        startConsumer(
          redis,
          { name: 'socket-offers', stream: keys.stream('offers'), consumerId, handler: onOfferEvent },
          deps.logger,
          metrics,
        ),
        startConsumer(
          redis,
          {
            name: 'socket-locations',
            stream: keys.stream('locations'),
            consumerId,
            handler: onLocation,
            maxAttempts: 1,
          },
          deps.logger,
          metrics,
        ),
      ];
      const timer = setInterval(
        () => void opsSnapshotTick().catch((err) => deps.logger.warn({ err }, 'ops snapshot failed')),
        OPS_SNAPSHOT_MS,
      );
      const alertTimer = setInterval(
        () => void alertsTick().catch((err) => deps.logger.warn({ err }, 'alert relay failed')),
        ALERT_RELAY_MS,
      );
      return async () => {
        clearInterval(timer);
        clearInterval(alertTimer);
        await Promise.all(stops.map((s) => s()));
      };
    },
  };
}
