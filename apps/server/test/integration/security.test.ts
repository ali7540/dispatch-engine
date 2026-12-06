// T36 security checklist (security.md): headers, CORS allow-list, refresh-cookie flags, body limits, error envelope.
// Authorization per route is in authz-matrix.test.ts; rate limits per user in auth.test.ts / copilot.test.ts.
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadSettings } from '../../src/config/settings.ts';
import { createTestContext, type TestContext } from '../helpers/deps.ts';
import { makeUser } from '../helpers/factories.ts';

let t: TestContext;
let secure: TestContext;
beforeAll(async () => {
  t = await createTestContext();
  // Production sets COOKIE_SECURE=true (settings refuse to boot otherwise); check the flag reaches the cookie.
  secure = await createTestContext({ settings: { ...loadSettings(process.env), cookieSecure: true } });
  await t.reset();
});
afterAll(async () => {
  await Promise.all([t.close(), secure.close()]);
});

const api = (p: string) => `/api/v1${p}`;

describe('security checklist (T36)', () => {
  it('helmet headers are set and x-powered-by is hidden', async () => {
    const res = await request(t.app).get('/healthz');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBe('SAMEORIGIN');
    expect(res.headers['content-security-policy']).toContain("default-src 'self'");
    expect(res.headers['strict-transport-security']).toContain('max-age=');
    expect(res.headers['referrer-policy']).toBe('no-referrer');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });

  it('CORS allows only the configured origins, with credentials', async () => {
    const ok = await request(t.app).get('/healthz').set('origin', 'http://localhost:5173');
    expect(ok.headers['access-control-allow-origin']).toBe('http://localhost:5173');
    expect(ok.headers['access-control-allow-credentials']).toBe('true');
    const evil = await request(t.app).get('/healthz').set('origin', 'https://evil.example');
    expect(evil.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('refresh cookie is HttpOnly, SameSite=Lax, path-scoped, and Secure when COOKIE_SECURE=true', async () => {
    const res = await request(secure.app)
      .post(api('/auth/register'))
      .send({ email: 'cookie@test.local', password: 'long-enough-pw', name: 'Cookie' });
    expect(res.status).toBe(201);
    const cookie = (res.headers['set-cookie'] as unknown as string[]).join(';');
    for (const flag of ['HttpOnly', 'Secure', 'SameSite=Lax', 'Path=/api/v1/auth']) expect(cookie).toContain(flag);
    expect(cookie).not.toMatch(/Domain=/i);
  });

  it('bodies over 64 KB are rejected with the error envelope (no stack, no internals)', async () => {
    const u = await makeUser(t, 'customer');
    const res = await request(t.app)
      .post(api('/orders'))
      .set('authorization', `Bearer ${u.token}`)
      .set('content-type', 'application/json')
      .send(JSON.stringify({ note: 'x'.repeat(70 * 1024) }));
    expect(res.status).toBe(400);
    expect(res.body.error).toMatchObject({ code: 'VALIDATION_ERROR', message: 'Request body too large' });
    expect(JSON.stringify(res.body)).not.toMatch(/at \w+ \(|node_modules|stack/);
  });

  it('malformed JSON gets the envelope, not a parser stack trace', async () => {
    const res = await request(t.app).post(api('/auth/login')).set('content-type', 'application/json').send('{"a":');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(JSON.stringify(res.body)).not.toMatch(/SyntaxError|at JSON\.parse/);
  });

  it('unknown routes get a 404 envelope', async () => {
    const res = await request(t.app).get(api('/nope'));
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });
});
