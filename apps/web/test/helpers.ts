// Fetch mock that answers by "METHOD path" and records every call.
import { vi } from 'vitest';

export type Reply = { status: number; body?: unknown };
export type Route = (call: { method: string; path: string; headers: Record<string, string> }) => Reply | undefined;

export function mockFetch(route: Route) {
  const calls: { method: string; path: string; headers: Record<string, string> }[] = [];
  const fn = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const path = String(input);
    const method = init?.method ?? 'GET';
    const headers = (init?.headers ?? {}) as Record<string, string>;
    calls.push({ method, path, headers });
    const r = route({ method, path, headers }) ?? {
      status: 404,
      body: { error: { code: 'NOT_FOUND', message: 'no mock' } },
    };
    return new Response(r.body === undefined ? null : JSON.stringify(r.body), {
      status: r.status,
      headers: { 'content-type': 'application/json' },
    });
  });
  vi.stubGlobal('fetch', fn);
  return { calls, fn };
}

export const USER = {
  customer: {
    id: '00000000-0000-7000-8000-000000000001',
    email: 'c@demo.local',
    name: 'Cee',
    role: 'customer' as const,
  },
  ops: { id: '00000000-0000-7000-8000-000000000002', email: 'o@demo.local', name: 'Ops', role: 'ops' as const },
};
