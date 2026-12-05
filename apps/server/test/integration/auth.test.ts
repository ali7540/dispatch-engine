// T06: register/login/refresh/logout, RBAC, rate limits.
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Role } from '@de/shared';
import { createTestContext, type TestContext } from '../helpers/deps.ts';
import { PASSWORD, makeUser } from '../helpers/factories.ts';

let t: TestContext;
beforeAll(async () => {
  t = await createTestContext();
});
beforeEach(() => t.reset());
afterAll(() => t.close());

const api = (path: string) => `/api/v1${path}`;
const cookieFrom = (res: request.Response): string => {
  const raw = res.headers['set-cookie'] as unknown as string[] | undefined;
  const c = raw?.find((x) => x.startsWith('de_rt='));
  if (!c) throw new Error('no refresh cookie');
  return c.split(';')[0]!;
};

describe('register & login', () => {
  it('register → 201 with access token + httpOnly refresh cookie; role is always customer', async () => {
    const res = await request(t.app)
      .post(api('/auth/register'))
      .send({ email: 'New@Test.local', password: 'long-enough-pw', name: 'New' });
    expect(res.status).toBe(201);
    expect(res.body.user).toMatchObject({ email: 'new@test.local', role: 'customer' });
    expect(typeof res.body.accessToken).toBe('string');
    const raw = (res.headers['set-cookie'] as unknown as string[]).join(';');
    expect(raw).toContain('HttpOnly');
    expect(raw).toContain('Path=/api/v1/auth');
  });

  it('register rejects role escalation attempts (strict schema)', async () => {
    const res = await request(t.app)
      .post(api('/auth/register'))
      .send({ email: 'x@test.local', password: 'long-enough-pw', name: 'X', role: 'ops' });
    expect(res.status).toBe(400);
  });

  it('duplicate email → 409', async () => {
    const body = { email: 'dup@test.local', password: 'long-enough-pw', name: 'D' };
    await request(t.app).post(api('/auth/register')).send(body);
    expect((await request(t.app).post(api('/auth/register')).send(body)).status).toBe(409);
  });

  it('wrong password and unknown email give the same 401 message', async () => {
    const u = await makeUser(t, 'customer');
    const a = await request(t.app).post(api('/auth/login')).send({ email: u.email, password: 'wrong-password' });
    const b = await request(t.app)
      .post(api('/auth/login'))
      .send({ email: 'nobody@test.local', password: 'wrong-password' });
    expect(a.status).toBe(401);
    expect(b.status).toBe(401);
    expect(a.body.error.message).toBe(b.body.error.message);
  });

  it('login → /me works with the token; without token → 401', async () => {
    const u = await makeUser(t, 'restaurant');
    const login = await request(t.app).post(api('/auth/login')).send({ email: u.email, password: PASSWORD });
    expect(login.status).toBe(200);
    const me = await request(t.app).get(api('/me')).set('authorization', `Bearer ${login.body.accessToken}`);
    expect(me.status).toBe(200);
    expect(me.body.user.id).toBe(u.id);
    expect((await request(t.app).get(api('/me'))).status).toBe(401);
  });

  it('expired access token → 401', async () => {
    const u = await makeUser(t, 'customer');
    t.clock.advance((t.deps.settings.accessTokenTtlSec + 1) * 1000);
    expect((await request(t.app).get(api('/me')).set('authorization', `Bearer ${u.token}`)).status).toBe(401);
  });

  it('password hash never appears in any response', async () => {
    const reg = await request(t.app)
      .post(api('/auth/register'))
      .send({ email: 'h@test.local', password: 'long-enough-pw', name: 'H' });
    const me = await request(t.app).get(api('/me')).set('authorization', `Bearer ${reg.body.accessToken}`);
    for (const body of [reg.body, me.body]) {
      const s = JSON.stringify(body);
      expect(s).not.toContain('argon2');
      expect(s).not.toContain('passwordHash');
    }
  });
});

describe('refresh tokens (ADR-0006)', () => {
  async function loggedIn() {
    const u = await makeUser(t, 'customer');
    const res = await request(t.app).post(api('/auth/login')).send({ email: u.email, password: PASSWORD });
    return cookieFrom(res);
  }

  it('refresh rotates token and old token reuse revokes family', async () => {
    const c1 = await loggedIn();
    const r1 = await request(t.app).post(api('/auth/refresh')).set('cookie', c1);
    expect(r1.status).toBe(200);
    const c2 = cookieFrom(r1);
    expect(c2).not.toBe(c1);

    t.clock.advance(60_000); // beyond the 10 s rotation grace window
    expect((await request(t.app).post(api('/auth/refresh')).set('cookie', c1)).status).toBe(401); // reuse!
    expect((await request(t.app).post(api('/auth/refresh')).set('cookie', c2)).status).toBe(401); // family revoked
  });

  it('concurrent refresh with same token: exactly one succeeds', async () => {
    const c1 = await loggedIn();
    const results = await Promise.all(
      Array.from({ length: 5 }, () => request(t.app).post(api('/auth/refresh')).set('cookie', c1)),
    );
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
  });

  it('logout revokes the session', async () => {
    const u = await makeUser(t, 'customer');
    const login = await request(t.app).post(api('/auth/login')).send({ email: u.email, password: PASSWORD });
    const c = cookieFrom(login);
    expect(
      (await request(t.app).post(api('/auth/logout')).set('authorization', `Bearer ${login.body.accessToken}`)).status,
    ).toBe(204);
    expect((await request(t.app).post(api('/auth/refresh')).set('cookie', c)).status).toBe(401);
  });
});

describe('rbac', () => {
  // One representative route per role (more routes are covered in each module's tests).
  const routes: { method: 'get' | 'post'; path: string; allowed: Role[] }[] = [
    { method: 'get', path: '/restaurants?lat=12.97&lng=77.6', allowed: ['customer', 'ops'] },
    { method: 'get', path: '/restaurant/me', allowed: ['restaurant'] },
    { method: 'post', path: '/rider/shift/start', allowed: ['rider'] },
    { method: 'get', path: '/orders', allowed: ['customer'] },
  ];
  const roles: Role[] = ['customer', 'restaurant', 'rider', 'ops'];

  it('every role not allowed on a route gets 403', async () => {
    const users = Object.fromEntries(await Promise.all(roles.map(async (r) => [r, await makeUser(t, r)] as const)));
    for (const route of routes) {
      for (const role of roles.filter((r) => !route.allowed.includes(r))) {
        const agent = request(t.app);
        const call = route.method === 'get' ? agent.get(api(route.path)) : agent.post(api(route.path));
        const res = await call.set('authorization', `Bearer ${users[role]!.token}`);
        expect(res.status, `${role} ${route.method} ${route.path}`).toBe(403);
      }
    }
  });
});

describe('rate limits', () => {
  it('6th login per email within a minute → 429 with Retry-After', async () => {
    const u = await makeUser(t, 'customer');
    for (let i = 0; i < 5; i++)
      await request(t.app).post(api('/auth/login')).send({ email: u.email, password: 'wrong-password' });
    const res = await request(t.app).post(api('/auth/login')).send({ email: u.email, password: PASSWORD });
    expect(res.status).toBe(429);
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('limits are per user id (two users do not share a bucket)', async () => {
    const a = await makeUser(t, 'customer');
    const b = await makeUser(t, 'customer');
    // Exhaust A's general bucket (300/min) directly for speed, then compare A and B.
    const { enforceLimit, LIMITS } = await import('../../src/lib/rate-limit.ts');
    for (let i = 0; i < LIMITS.generalPerUser.limit; i++)
      await enforceLimit(t.deps.redis, t.clock, LIMITS.generalPerUser, a.id);
    expect((await request(t.app).get(api('/me')).set('authorization', `Bearer ${a.token}`)).status).toBe(429);
    expect((await request(t.app).get(api('/me')).set('authorization', `Bearer ${b.token}`)).status).toBe(200);
  });
});
