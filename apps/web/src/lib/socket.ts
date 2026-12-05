// One Socket.IO connection per tab, opened after login with the access token in the handshake (API §10).
// Payloads are validated by the feature code that uses them (shared Zod schemas, follow-up F4).
import { io, type Socket } from 'socket.io-client';
import { authStore } from './auth-store.ts';

let socket: Socket | null = null;

export function getSocket(): Socket {
  if (socket) return socket;
  socket = io({
    path: '/socket.io',
    transports: ['websocket'],
    // A function, so every reconnect uses the CURRENT (possibly refreshed) token.
    auth: (cb) => cb({ token: authStore.token() ?? '' }),
  });
  return socket;
}

export function closeSocket(): void {
  socket?.disconnect();
  socket = null;
}
