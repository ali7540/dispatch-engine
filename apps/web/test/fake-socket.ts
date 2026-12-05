// A stand-in for the Socket.IO client: tests push server events with `serverEmit` and read what the page sent.
import { vi } from 'vitest';

type Fn = (payload: unknown) => void;

export class FakeSocket {
  handlers = new Map<string, Set<Fn>>();
  sent: { event: string; payload: unknown }[] = [];
  on(event: string, fn: Fn) {
    if (!this.handlers.has(event)) this.handlers.set(event, new Set());
    this.handlers.get(event)!.add(fn);
    return this;
  }
  off(event: string, fn: Fn) {
    this.handlers.get(event)?.delete(fn);
    return this;
  }
  emit(event: string, payload?: unknown) {
    this.sent.push({ event, payload });
    return this;
  }
  /** Simulates the server pushing `event`. */
  serverEmit(event: string, payload: unknown) {
    for (const fn of this.handlers.get(event) ?? []) fn(payload);
  }
}

export const fakeSocket = new FakeSocket();

/** Call at the top of a test file: `vi.mock('../src/lib/socket.ts', () => socketModule())`. */
export const socketModule = () => ({ getSocket: vi.fn(() => fakeSocket), closeSocket: vi.fn() });
