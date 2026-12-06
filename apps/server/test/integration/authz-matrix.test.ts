// T36 AC2: authorization matrix generated from the Express router table.
// The route list is read from the live app (every layer, nested routers included) and compared with both the matrix
// below and the endpoint tables in docs/API.md, so a new route without a matrix case — or without docs — fails here.
// For every protected route: no token → 401, every role outside the matrix → 403 (role check), every allowed role
// passes the role check (it may still fail validation/ownership/404 with a fake id; that is tested per module).
import { readFileSync } from 'node:fs';
import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Role } from '@de/shared';
import { loadSettings } from '../../src/config/settings.ts';
import { createTestContext, type TestContext } from '../helpers/deps.ts';
import { makeUser, type TestUser } from '../helpers/factories.ts';

type Access = 'public' | 'any' | Role[];
const OPS: Role[] = ['ops'];
const RIDER: Role[] = ['rider'];
const RESTAURANT: Role[] = ['restaurant'];
const CUSTOMER: Role[] = ['customer'];
const ROLES: Role[] = ['customer', 'restaurant', 'rider', 'ops'];

/** Who may call each route (security.md: every route declares its roles). Paths as in docs/API.md. */
const MATRIX: Record<string, Access> = {
  'GET /healthz': 'public',
  'GET /readyz': 'public',
  'GET /metrics': 'public', // METRICS_TOKEN outside dev; tested in health-schema.test.ts
  'POST /auth/register': 'public',
  'POST /auth/login': 'public',
  'POST /auth/refresh': 'public', // refresh cookie, tested in auth.test.ts
  'POST /auth/logout': 'any',
  'GET /me': 'any',
  'GET /restaurants': ['customer', 'ops'],
  'GET /restaurants/:id': ['customer', 'ops'],
  'GET /restaurant/me': RESTAURANT,
  'PATCH /restaurant/me': RESTAURANT,
  'PATCH /restaurant/me/menu-items/:itemId': RESTAURANT,
  'GET /restaurant/me/orders': RESTAURANT,
  'POST /orders': CUSTOMER,
  'GET /orders': CUSTOMER,
  'GET /orders/:id': ROLES,
  'GET /orders/:id/tracking': ['customer', 'ops'],
  'POST /orders/:id/cancel': ['customer', 'restaurant', 'ops'],
  'POST /orders/:id/accept': RESTAURANT,
  'POST /orders/:id/reject': RESTAURANT,
  'PATCH /orders/:id/prep-time': RESTAURANT,
  'POST /orders/:id/ready': RESTAURANT,
  'POST /orders/:id/arrived-pickup': RIDER,
  'POST /orders/:id/picked-up': RIDER,
  'POST /orders/:id/delivered': RIDER,
  'GET /rider/shift': RIDER,
  'POST /rider/shift/start': RIDER,
  'POST /rider/shift/end': RIDER,
  'POST /rider/location': RIDER,
  'POST /rider/locations/batch': RIDER,
  'GET /rider/offers/current': RIDER,
  'POST /rider/offers/:id/accept': RIDER,
  'POST /rider/offers/:id/decline': RIDER,
  'GET /rider/tasks': RIDER,
  'GET /rider/earnings': RIDER,
  'GET /ops/riders': OPS,
  'GET /ops/riders/:id': OPS,
  'POST /ops/riders/:id/suspend': OPS,
  'GET /ops/orders': OPS,
  'GET /ops/orders/:id': OPS,
  'POST /ops/orders/:id/reassign': OPS,
  'POST /ops/orders/:id/retry-dispatch': OPS,
  'GET /ops/zones': OPS,
  'GET /ops/zones/:id/stats': OPS,
  'GET /ops/analytics/summary': OPS,
  'GET /ops/analytics/timeseries': OPS,
  'GET /ops/analytics/eta-accuracy': OPS,
  'GET /ops/demand/forecast': OPS,
  'GET /ops/config/dispatch': OPS,
  'PUT /ops/config/dispatch': OPS,
  'GET /ops/alerts': OPS,
  'GET /ops/audit': OPS,
  'POST /ops/copilot/chat': OPS,
  'GET /ops/copilot/conversations/:id': OPS,
  'POST /ops/copilot/explain-assignment/:orderId': OPS,
  'POST /dev/sim/tokens': OPS,
  'POST /dev/sim/rider-tokens': OPS,
  'POST /dev/sim/runs': OPS,
  'POST /dev/sim/runs/:id/finish': OPS,
  'POST /dev/sim/reset': OPS,
};

interface Layer {
  rawPath?: string;
  route?: { path: string; methods: Record<string, boolean> };
  handle?: { stack?: Layer[] };
}

/** Path parameter names are not part of the contract (`:id` vs `:orderId`), so comparisons ignore them. */
const shape = (routes: string[]) => routes.map((r) => r.replace(/:\w+/g, ':param')).sort();

/** Every `METHOD /path` in the app, with the `/api/v1` prefix removed so keys match API.md. */
function routesOf(app: Express): string[] {
  const out: string[] = [];
  const walk = (stack: Layer[], prefix: string) => {
    for (const l of stack) {
      if (l.route) {
        for (const m of Object.keys(l.route.methods)) out.push(`${m.toUpperCase()} ${prefix}${l.route.path}`);
      } else if (l.handle?.stack) {
        walk(l.handle.stack, prefix + (l.rawPath && l.rawPath !== '/' ? l.rawPath : ''));
      }
    }
  };
  walk((app as unknown as { router: { stack: Layer[] } }).router.stack, '');
  return [...new Set(out.map((r) => r.replace(' /api/v1/', ' /')))].sort();
}

/** Endpoint rows of the API.md tables: "| GET | `/orders/:id?x` | …" → "GET /orders/:id". */
function routesInApiDoc(): string[] {
  const doc = readFileSync(new URL('../../../../docs/API.md', import.meta.url), 'utf8');
  const rows = [...doc.matchAll(/^\| (GET|POST|PUT|PATCH|DELETE) \| `([^`?]+)/gm)];
  return [...new Set(rows.map((m) => `${m[1]} ${m[2]}`))].sort();
}

const FAKE_ID = '0190a000-0000-7000-8000-000000000000';
const urlOf = (path: string) =>
  path.startsWith('/healthz') || path.startsWith('/readyz') || path.startsWith('/metrics')
    ? path
    : `/api/v1${path.replace(/:\w+/g, FAKE_ID)}`;

let t: TestContext;
const users = {} as Record<Role, TestUser>;
beforeAll(async () => {
  // simEnabled so the dev routes are mounted and covered too (they are 404 in production, T38).
  t = await createTestContext({ settings: { ...loadSettings(process.env), simEnabled: true } });
  await t.reset();
  for (const role of ROLES) users[role] = await makeUser(t, role);
});
afterAll(() => t.close());

function call(method: string, path: string, token?: string) {
  const req = request(t.app)[method.toLowerCase() as 'get' | 'post' | 'put' | 'patch' | 'delete'](urlOf(path));
  if (token) req.set('authorization', `Bearer ${token}`);
  return method === 'GET' ? req : req.send({});
}

const ROLE_DENIED = /^This action requires role/;

describe('authorization matrix (T36 AC2)', () => {
  it('every route in the router has a matrix case, and the matrix has no stale entries', () => {
    expect(shape(routesOf(t.app))).toEqual(shape(Object.keys(MATRIX)));
  });

  it('regression: E018 every route in the router is documented in docs/API.md, and every documented route exists', () => {
    expect(shape(routesOf(t.app))).toEqual(shape(routesInApiDoc()));
  });

  const protectedRoutes = Object.entries(MATRIX).filter(([, a]) => a !== 'public');
  it.each(protectedRoutes)('%s', async (route, access) => {
    const [method, path] = route.split(' ') as [string, string];
    const anon = await call(method, path);
    expect(anon.status, `${route} without a token`).toBe(401);
    for (const role of ROLES) {
      const res = await call(method, path, users[role].token);
      const allowed = access === 'any' || access.includes(role);
      if (allowed) {
        expect(res.status, `${route} as ${role}`).not.toBe(401);
        expect(String(res.body?.error?.message ?? ''), `${route} as ${role}`).not.toMatch(ROLE_DENIED);
      } else {
        expect(res.status, `${route} as ${role}`).toBe(403);
        expect(res.body.error.code).toBe('FORBIDDEN');
      }
    }
  });
});
