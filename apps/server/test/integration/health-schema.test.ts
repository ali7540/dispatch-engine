// T02 (app skeleton) + T04 (schema backstops, roles).
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createRedis } from '../../src/redis/client.ts';
import { buildApp } from '../../src/app.ts';
import { AppError } from '../../src/lib/errors.ts';
import { createTestContext, type TestContext } from '../helpers/deps.ts';
import { makeRestaurant, makeUser } from '../helpers/factories.ts';
import { uuidv7 } from '../../src/lib/ids.ts';
import { pointEwkt } from '../../src/lib/geo-sql.ts';

let t: TestContext;
beforeAll(async () => {
  t = await createTestContext();
});
beforeEach(() => t.reset());
afterAll(() => t.close());

describe('health & errors (T02)', () => {
  it('/healthz is 200', async () => {
    const res = await request(t.app).get('/healthz');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
  });

  it('/readyz is 200 with healthy deps and 503 when Redis is down', async () => {
    expect((await request(t.app).get('/readyz')).status).toBe(200);
    const deadRedis = createRedis(t.deps.settings.redisUrl);
    await deadRedis.quit();
    const app = buildApp({ ...t.deps, redis: deadRedis });
    const res = await request(app).get('/readyz');
    expect(res.status).toBe(503);
    expect(res.body.redis).toBe('down');
  });

  it('unknown route → 404 envelope with x-request-id', async () => {
    const res = await request(t.app).get('/api/v1/nope');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
    expect(res.body.error.requestId).toBe(res.headers['x-request-id']);
  });

  it('AppError maps to its status and envelope; unknown errors become 500 INTERNAL without details', async () => {
    const express = (await import('express')).default;
    const { errorHandler, requestContext } = await import('../../src/lib/middleware.ts');
    const app = express();
    app.use(requestContext(t.deps.logger));
    app.get('/boom-app', () => {
      throw new AppError('RESTAURANT_CLOSED', 'closed', { id: 1 });
    });
    app.get('/boom-raw', () => {
      throw new Error('secret db detail');
    });
    app.use(errorHandler());
    const a = await request(app).get('/boom-app');
    expect(a.status).toBe(409);
    expect(a.body.error).toMatchObject({ code: 'RESTAURANT_CLOSED', message: 'closed', details: { id: 1 } });
    const b = await request(app).get('/boom-raw');
    expect(b.status).toBe(500);
    expect(b.body.error.code).toBe('INTERNAL');
    expect(JSON.stringify(b.body)).not.toContain('secret db detail');
  });

  it('malformed JSON → 400 VALIDATION_ERROR', async () => {
    const res = await request(t.app).post('/api/v1/auth/login').set('content-type', 'application/json').send('{bad');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('/metrics is open in test/dev and requires a token in production', async () => {
    expect((await request(t.app).get('/metrics')).status).toBe(200);
    const prod = buildApp({
      ...t.deps,
      settings: { ...t.deps.settings, isProduction: true, metricsToken: 'prod-token-123' },
    });
    expect((await request(prod).get('/metrics')).status).toBe(401);
    expect((await request(prod).get('/metrics').set('authorization', 'Bearer prod-token-123')).status).toBe(200);
  });
});

describe('schema backstops (T04)', () => {
  async function pendingOfferSetup() {
    const r = await makeRestaurant(t);
    const customer = await makeUser(t, 'customer');
    const rider1 = await makeUser(t, 'rider');
    const rider2 = await makeUser(t, 'rider');
    const orderId = uuidv7();
    const p = pointEwkt(r.location);
    await t.deps.db.query(
      `INSERT INTO orders (id, customer_id, restaurant_id, status, items_total_paise, delivery_fee_paise, rider_payout_paise,
         pickup_location, pickup_zone_id, drop_location, drop_zone_id, drop_address_text, placed_at, updated_at)
       VALUES ($1, $2, $3, 'DISPATCHING', 100, 100, 100, $4, $5, $4, $5, 'x', now(), now())`,
      [orderId, customer.id, r.id, p, r.zoneId],
    );
    const offer = (riderId: string, attempt: number, oid = orderId) =>
      t.deps.db.query(
        `INSERT INTO offers (id, order_id, rider_id, attempt_no, status, payout_paise, sent_at, expires_at)
         VALUES ($1, $2, $3, $4, 'PENDING', 100, now(), now() + interval '20 seconds')`,
        [uuidv7(), oid, riderId, attempt],
      );
    return { orderId, rider1, rider2, offer, customer, r };
  }

  it('invariant: INV-1 partial unique index allows only one PENDING offer per order', async () => {
    const s = await pendingOfferSetup();
    await s.offer(s.rider1.id, 1);
    await expect(s.offer(s.rider2.id, 2)).rejects.toThrow('offers_one_pending_per_order');
  });

  it('invariant: INV-2 partial unique index allows only one PENDING offer per rider', async () => {
    const s = await pendingOfferSetup();
    await s.offer(s.rider1.id, 1);
    const order2 = uuidv7();
    await t.deps.db.query(
      `INSERT INTO orders (id, customer_id, restaurant_id, status, items_total_paise, delivery_fee_paise, rider_payout_paise,
         pickup_location, pickup_zone_id, drop_location, drop_zone_id, drop_address_text, placed_at, updated_at)
       SELECT $1, customer_id, restaurant_id, status, 1, 1, 1, pickup_location, pickup_zone_id, drop_location, drop_zone_id, 'y', now(), now()
         FROM orders WHERE id = $2`,
      [order2, s.orderId],
    );
    await expect(s.offer(s.rider1.id, 1, order2)).rejects.toThrow('offers_one_pending_per_rider');
  });

  it('roles: dispatch_app cannot CREATE TABLE', async () => {
    await expect(t.deps.db.query('CREATE TABLE hack (x int)')).rejects.toThrow(/permission denied/);
  });

  it('one open shift per rider (unique partial index)', async () => {
    const rider = await makeUser(t, 'rider');
    await t.deps.db.query(`INSERT INTO rider_shifts (id, rider_id, started_at) VALUES ($1, $2, now())`, [
      uuidv7(),
      rider.id,
    ]);
    await expect(
      t.deps.db.query(`INSERT INTO rider_shifts (id, rider_id, started_at) VALUES ($1, $2, now())`, [
        uuidv7(),
        rider.id,
      ]),
    ).rejects.toThrow('rider_shifts_one_open_idx');
  });

  it('nearby-restaurants query can use the GIST index', async () => {
    await makeRestaurant(t);
    // Tiny tables make Postgres prefer a seq scan, so disable it on ONE connection to prove the index is usable.
    const client = await t.ownerPool.connect();
    try {
      await client.query('SET enable_seqscan = off');
      const plan = await client.query(
        `EXPLAIN SELECT id FROM restaurants r WHERE ST_DWithin(r.location, $1::geography, 7000) ORDER BY r.location <-> $1::geography LIMIT 20`,
        [pointEwkt({ lat: 12.97, lng: 77.6 })],
      );
      expect(plan.rows.map((r) => r['QUERY PLAN']).join('\n')).toContain('restaurants_location_gist');
    } finally {
      await client.query('RESET enable_seqscan');
      client.release();
    }
  });
});
