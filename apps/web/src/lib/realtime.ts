// React hooks over the one Socket.IO connection (frontend.md: subscribe in effects with cleanup,
// validate every payload with the shared Zod schema before using it — follow-up F4).
import { useEffect, useRef } from 'react';
import type { z } from 'zod';
import { SOCKET_EVENTS } from '@de/shared';
import { getSocket } from './socket.ts';

/** Calls `handler` with each valid payload of `event`. Invalid payloads are dropped (and logged in dev). */
export function useSocketEvent<S extends z.ZodType>(
  event: string,
  schema: S,
  handler: (payload: z.infer<S>) => void,
  enabled = true,
): void {
  const latest = useRef(handler);
  latest.current = handler;
  useEffect(() => {
    if (!enabled) return;
    const socket = getSocket();
    const listener = (raw: unknown) => {
      const parsed = schema.safeParse(raw);
      if (parsed.success) latest.current(parsed.data);
      else if (import.meta.env.DEV) console.warn(`[socket] invalid ${event} payload`, parsed.error.issues);
    };
    socket.on(event, listener);
    return () => {
      socket.off(event, listener);
    };
  }, [event, schema, enabled]);
}

/** Joins the `order:{id}` room while mounted (server checks ownership; API §10), rejoining after reconnects. */
export function useOrderRoom(orderId: string | undefined): void {
  useEffect(() => {
    if (!orderId) return;
    const socket = getSocket();
    const join = () => socket.emit(SOCKET_EVENTS.orderSubscribe, { orderId });
    join();
    socket.on('connect', join);
    return () => {
      socket.off('connect', join);
      socket.emit(SOCKET_EVENTS.orderUnsubscribe, { orderId });
    };
  }, [orderId]);
}
