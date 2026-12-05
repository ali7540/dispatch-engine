// Socket.IO server (docs/API.md §10). Authenticates in the handshake, auto-joins personal rooms,
// and checks ownership on every subscribe — the client never chooses rooms directly (security.md).
import type { Server as HttpServer } from 'node:http';
import { Server } from 'socket.io';
import { createAdapter } from '@socket.io/redis-adapter';
import { SOCKET_EVENTS, Uuid, type Role } from '@de/shared';
import { z } from 'zod';
import type { AppDeps } from '../deps.ts';
import { verifyAccessToken } from '../modules/auth/tokens.ts';
import { findByOwner } from '../modules/restaurants/repo.ts';
import { findOrder } from '../modules/orders/repo.ts';
import { canView } from '../modules/orders/service.ts';

export interface SocketUser {
  id: string;
  role: Role;
  sessionId: string;
}

export interface SocketData {
  user: SocketUser;
  /** Ops map viewport: [minLng, minLat, maxLng, maxLat]. */
  viewport?: [number, number, number, number];
}

export const rooms = {
  user: (id: string) => `user:${id}`,
  rider: (id: string) => `rider:${id}`,
  restaurant: (id: string) => `restaurant:${id}`,
  order: (id: string) => `order:${id}`,
  ops: () => 'ops',
};

const Viewport = z.strictObject({
  bbox: z.tuple([
    z.number().min(-180).max(180),
    z.number().min(-90).max(90),
    z.number().min(-180).max(180),
    z.number().min(-90).max(90),
  ]),
});
const SubscribeOrder = z.strictObject({ orderId: Uuid });

type Ack = (res: { ok: true } | { ok: false; error: string }) => void;

export function createSocketServer(http: HttpServer, deps: AppDeps): Server {
  const io = new Server(http, {
    path: '/socket.io',
    cors: { origin: deps.settings.corsOrigins, credentials: true },
    serveClient: false,
  });
  const pub = deps.redis.duplicate();
  const sub = deps.redis.duplicate();
  io.adapter(createAdapter(pub, sub, { key: 'de:socket.io' }));

  io.use(async (socket, next) => {
    try {
      const token = (socket.handshake.auth as { token?: unknown })?.token;
      if (typeof token !== 'string') throw new Error('missing token');
      const claims = await verifyAccessToken(token, deps.settings.jwtSecret, deps.clock.now());
      (socket.data as SocketData).user = { id: claims.sub, role: claims.role, sessionId: claims.sid };
      next();
    } catch {
      next(new Error('UNAUTHENTICATED'));
    }
  });

  io.on('connection', async (socket) => {
    const data = socket.data as SocketData;
    const user = data.user;
    await socket.join(rooms.user(user.id));
    if (user.role === 'rider') await socket.join(rooms.rider(user.id));
    if (user.role === 'ops') await socket.join(rooms.ops());
    if (user.role === 'restaurant') {
      const r = await findByOwner(deps.db, user.id);
      if (r) await socket.join(rooms.restaurant(r.id));
    }

    socket.on(SOCKET_EVENTS.orderSubscribe, async (payload: unknown, ack?: Ack) => {
      const parsed = SubscribeOrder.safeParse(payload);
      if (!parsed.success) return ack?.({ ok: false, error: 'VALIDATION_ERROR' });
      const order = await findOrder(deps.db, parsed.data.orderId);
      // Same visibility rule as the REST API; not visible ⇒ NOT_FOUND (don't leak existence).
      if (!order || !canView(order, user)) return ack?.({ ok: false, error: 'NOT_FOUND' });
      await socket.join(rooms.order(order.id));
      ack?.({ ok: true });
    });

    socket.on(SOCKET_EVENTS.orderUnsubscribe, async (payload: unknown) => {
      const parsed = SubscribeOrder.safeParse(payload);
      if (parsed.success) await socket.leave(rooms.order(parsed.data.orderId));
    });

    socket.on(SOCKET_EVENTS.opsViewport, (payload: unknown, ack?: Ack) => {
      if (user.role !== 'ops') return ack?.({ ok: false, error: 'FORBIDDEN' });
      const parsed = Viewport.safeParse(payload);
      if (!parsed.success) return ack?.({ ok: false, error: 'VALIDATION_ERROR' });
      data.viewport = parsed.data.bbox;
      ack?.({ ok: true });
    });
  });

  return io;
}
