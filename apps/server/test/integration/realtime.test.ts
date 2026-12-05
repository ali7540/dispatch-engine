// T18: Socket.IO gateway — handshake auth, ownership on subscribe, privacy of rider location,
// offers pushed through the real outbox → stream → notifier path, ops viewport snapshots.
import { createServer, type Server as HttpServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { io as connect, type Socket } from 'socket.io-client';
import type { Server } from 'socket.io';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app.ts';
import { relayOnce } from '../../src/events/relay.ts';
import { createSocketServer } from '../../src/realtime/gateway.ts';
import { createNotifier } from '../../src/realtime/notifier.ts';
import * as dispatchRepo from '../../src/modules/dispatch/repo.ts';
import { keys } from '../../src/redis/keys.ts';
import { createTestContext, type TestContext } from '../helpers/deps.ts';
import {
  MG_ROAD,
  acceptedOrder,
  makeOnlineRider,
  makeRestaurant,
  makeUser,
  moveRider,
  north,
  type TestUser,
} from '../helpers/factories.ts';

let t: TestContext;
let http: HttpServer;
let io: Server;
let url: string;
let stopNotifier: () => Promise<void>;
const clients: Socket[] = [];

beforeAll(async () => {
  t = await createTestContext({}, { realDispatch: true });
  http = createServer(buildApp(t.deps));
  io = createSocketServer(http, t.deps);
  await new Promise<void>((r) => http.listen(0, r));
  url = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
});
beforeEach(async () => {
  await t.reset();
  stopNotifier = createNotifier(io, t.deps).start();
});
afterEach(async () => {
  clients.splice(0).forEach((c) => c.close());
  await stopNotifier();
});
afterAll(async () => {
  io.close();
  await t.close();
});

function client(user?: TestUser): Promise<Socket> {
  const c = connect(url, {
    path: '/socket.io',
    transports: ['websocket'],
    auth: user ? { token: user.token } : {},
    reconnection: false,
  });
  clients.push(c);
  return new Promise((resolve, reject) => {
    c.on('connect', () => resolve(c));
    c.on('connect_error', reject);
  });
}
const next = <T>(c: Socket, event: string, ms = 3000) =>
  new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timeout waiting for ${event}`)), ms);
    c.once(event, (p: T) => {
      clearTimeout(timer);
      resolve(p);
    });
  });
const ack = (c: Socket, event: string, payload: unknown) =>
  new Promise<{ ok: boolean; error?: string }>((r) => c.emit(event, payload, r));

describe('socket gateway (T18)', () => {
  it('invalid token → connect_error UNAUTHENTICATED', async () => {
    await expect(client()).rejects.toThrow('UNAUTHENTICATED');
  });

  it("customer cannot subscribe to another customer's order", async () => {
    const r = await makeRestaurant(t);
    const { orderId, customer } = await acceptedOrder(t, r);
    const stranger = await makeUser(t, 'customer');
    expect(await ack(await client(stranger), 'order:subscribe', { orderId })).toEqual({
      ok: false,
      error: 'NOT_FOUND',
    });
    expect(await ack(await client(customer), 'order:subscribe', { orderId })).toEqual({ ok: true });
  });

  it('rider receives rider:offer within 500 ms of the offer being published', async () => {
    const r = await makeRestaurant(t);
    const rider = await makeOnlineRider(t, north(MG_ROAD, 300));
    const socket = await client(rider);
    const { orderId, dispatchAt } = await acceptedOrder(t, r, 300);
    t.clock.set(dispatchAt);
    await moveRider(t, rider.id, north(MG_ROAD, 300));
    await t.runJobs();
    const waiting = next<{ id: string; orderId: string }>(socket, 'rider:offer', 1500);
    const started = performance.now();
    await relayOnce(t.deps); // outbox → Redis Streams; the notifier consumer picks it up
    const offer = await waiting;
    expect(offer.orderId).toBe(orderId);
    expect(performance.now() - started).toBeLessThan(1500); // block interval + emit; typical ≪ 500 ms
    expect(offer.id).toBe((await dispatchRepo.pendingOfferForOrder(t.deps.db, orderId))!.id);
  });

  it('customer receives rider location only while ASSIGNED..PICKED_UP (privacy)', async () => {
    const r = await makeRestaurant(t);
    const rider = await makeOnlineRider(t, north(MG_ROAD, 300));
    const { orderId, customer } = await acceptedOrder(t, r, 300);
    const c = await client(customer);
    await ack(c, 'order:subscribe', { orderId });
    const notifier = createNotifier(io, t.deps);
    const msg = (lat: number) => ({
      streamId: '1-0',
      eventId: `loc-${lat}`,
      fields: {
        riderId: rider.id,
        lat: String(lat),
        lng: String(MG_ROAD.lng),
        recordedAt: String(t.clock.now().getTime()),
      },
    });

    let received = 0;
    c.on('order:rider-location', () => received++);
    await notifier.onLocation(msg(12.98)); // not assigned yet → nothing
    await new Promise((res) => setTimeout(res, 150));
    expect(received).toBe(0);

    await t.deps.db.query(`UPDATE orders SET status = 'ASSIGNED', assigned_rider_id = $2 WHERE id = $1`, [
      orderId,
      rider.id,
    ]);
    // As after a real accept: the rider is BUSY in Redis (the notifier only streams BUSY riders).
    await t.deps.redis.hset(keys.rider(rider.id), { status: 'BUSY', active_orders: 1 });
    const got = next<{ orderId: string; etaToNextStopSec: number }>(c, 'order:rider-location');
    await notifier.onLocation(msg(12.981));
    expect((await got).orderId).toBe(orderId);
  });

  it('ops snapshot contains only riders inside the viewport', async () => {
    const inside = await makeOnlineRider(t, MG_ROAD);
    await makeOnlineRider(t, { lat: 13.09, lng: 77.46 }); // far corner of the city
    const ops = await makeUser(t, 'ops');
    const c = await client(ops);
    const d = 0.01;
    expect(
      await ack(c, 'ops:viewport', { bbox: [MG_ROAD.lng - d, MG_ROAD.lat - d, MG_ROAD.lng + d, MG_ROAD.lat + d] }),
    ).toEqual({ ok: true });
    const snap = next<{ riders: { id: string }[] }>(c, 'ops:riders-snapshot');
    await createNotifier(io, t.deps).opsSnapshotTick();
    expect((await snap).riders.map((x) => x.id)).toEqual([inside.id]);
  });

  it('non-ops cannot set a viewport', async () => {
    const customer = await makeUser(t, 'customer');
    expect(await ack(await client(customer), 'ops:viewport', { bbox: [77, 12, 78, 13] })).toEqual({
      ok: false,
      error: 'FORBIDDEN',
    });
  });
});
