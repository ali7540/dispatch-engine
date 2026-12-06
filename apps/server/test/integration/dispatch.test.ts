// T15 + T16: dispatch trigger timing, offers, decision records, accept/decline/expiry, UNASSIGNABLE.
// Time never passes on its own: tests move the FixedClock and call t.runJobs() (ADR-0013).
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { engineFor } from '../../src/bootstrap.ts';
import { FakeMlClient } from '../../src/clients/ml/fake-ml-client.ts';
import { HttpMlClient } from '../../src/clients/ml/http-ml-client.ts';
import type { AppDeps } from '../../src/deps.ts';
import { baselineEtaSec } from '../../src/domain/ml-baselines.ts';
import { MAX_ATTEMPTS } from '../../src/domain/dispatch/config.ts';
import { JobScheduler, jobIds } from '../../src/jobs/scheduler.ts';
import { silentLogger } from '../../src/config/logger.ts';
import { uuidv7 } from '../../src/lib/ids.ts';
import { keys } from '../../src/redis/keys.ts';
import * as dispatchRepo from '../../src/modules/dispatch/repo.ts';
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
beforeAll(async () => {
  t = await createTestContext({}, { realDispatch: true });
});
beforeEach(() => t.reset());
afterAll(() => t.close());

const api = (p: string) => `/api/v1${p}`;
const pending = (orderId: string) => dispatchRepo.pendingOfferForOrder(t.deps.db, orderId);
const accept = (rider: TestUser, offerId: string, key = uuidv7()) =>
  request(t.app)
    .post(api(`/rider/offers/${offerId}/accept`))
    .set('authorization', `Bearer ${rider.token}`)
    .set('idempotency-key', key)
    .send({});
const orderStatus = async (id: string) =>
  (await t.deps.db.query(`SELECT status FROM orders WHERE id = $1`, [id])).rows[0].status as string;

/** Jump to `at`, refresh every rider's GPS (so nobody is stale), run due jobs. */
async function runAt(at: Date, riders: { id: string; at: { lat: number; lng: number } }[] = []) {
  t.clock.set(at);
  for (const r of riders) await moveRider(t, r.id, r.at);
  await t.runJobs();
}

describe('dispatch timing (T15 AC1)', () => {
  it('SMART dispatches at ready − ETA − buffer; nothing happens before that', async () => {
    const r = await makeRestaurant(t);
    const rider = await makeOnlineRider(t, north(MG_ROAD, 800));
    const { orderId, dispatchAt } = await acceptedOrder(t, r, 1200);
    expect(dispatchAt.toISOString()).toBe('2026-12-01T12:08:00.000Z');
    expect((await t.deps.jobs.isScheduled(jobIds.dispatchTrigger(orderId)))?.toISOString()).toBe(
      '2026-12-01T12:08:00.000Z',
    );

    await runAt(new Date('2026-12-01T12:07:59Z'), [{ id: rider.id, at: north(MG_ROAD, 800) }]);
    expect(await orderStatus(orderId)).toBe('ACCEPTED');
    await runAt(dispatchAt, [{ id: rider.id, at: north(MG_ROAD, 800) }]);
    expect(await orderStatus(orderId)).toBe('DISPATCHING');
    expect((await pending(orderId))?.riderId).toBe(rider.id);
  });

  it('NEAREST (baseline) dispatches immediately at accept', async () => {
    await t.ownerPool.query(`INSERT INTO dispatch_config (strategy, weights, reason) VALUES ('NEAREST', '{}', 'test')`);
    const r = await makeRestaurant(t);
    await makeOnlineRider(t, north(MG_ROAD, 800));
    const { orderId, dispatchAt } = await acceptedOrder(t, r, 1200);
    expect(dispatchAt.toISOString()).toBe('2026-12-01T12:00:00.000Z');
    await t.runJobs();
    expect(await pending(orderId)).not.toBeNull();
  });
});

describe('offers & decisions (T15)', () => {
  it('invariant: INV-9 every offer has a decision with weights, model versions and ≤ 10 candidates', async () => {
    const r = await makeRestaurant(t);
    const riders = await Promise.all(
      Array.from({ length: 12 }, (_, i) => makeOnlineRider(t, north(MG_ROAD, 200 + i * 100))),
    );
    const { orderId, dispatchAt } = await acceptedOrder(t, r);
    await runAt(
      dispatchAt,
      riders.map((x, i) => ({ id: x.id, at: north(MG_ROAD, 200 + i * 100) })),
    );
    const offer = (await pending(orderId))!;
    const [d] = await dispatchRepo.decisionsForOrder(t.deps.db, orderId);
    expect(d).toMatchObject({
      outcome: 'OFFERED',
      strategy: 'SMART',
      chosenRiderId: offer.riderId,
      modelVersions: { eta: 'heuristic' },
    });
    expect(d!.weights.acc).toBe(300);
    expect(d!.candidates.length).toBeLessThanOrEqual(10);
    expect(d!.candidates[0]!.riderId).toBe(offer.riderId);
    expect(offer.decisionId).toBe(d!.id);
  });

  it('invariant: INV-1 two concurrent attempts for the same order → one PENDING offer', async () => {
    const r = await makeRestaurant(t);
    const a = await makeOnlineRider(t, north(MG_ROAD, 300));
    const b = await makeOnlineRider(t, north(MG_ROAD, 600));
    const { orderId, dispatchAt } = await acceptedOrder(t, r);
    t.clock.set(dispatchAt);
    await moveRider(t, a.id, north(MG_ROAD, 300));
    await moveRider(t, b.id, north(MG_ROAD, 600));
    await t.deps.db.query(`UPDATE orders SET status = 'DISPATCHING' WHERE id = $1`, [orderId]);
    const engine = engineFor(t.deps);
    await Promise.all([engine.attempt(orderId), engine.attempt(orderId), engine.attempt(orderId)]);
    const { rows } = await t.deps.db.query(
      `SELECT count(*)::int AS n FROM offers WHERE order_id = $1 AND status = 'PENDING'`,
      [orderId],
    );
    expect(rows[0].n).toBe(1);
    // whoever lost must have been released in Redis
    const statuses = await Promise.all([a.id, b.id].map((id) => t.deps.redis.hget(keys.rider(id), 'status')));
    expect(statuses.filter((s) => s === 'RESERVED')).toHaveLength(1);
  });

  it('two orders racing for one idle rider → one gets them, the other offers the next rider (DEMO-3)', async () => {
    const r1 = await makeRestaurant(t);
    const r2 = await makeRestaurant(t, { location: north(MG_ROAD, 50) });
    const star = await makeOnlineRider(t, north(MG_ROAD, 100));
    const backup = await makeOnlineRider(t, north(MG_ROAD, 1500));
    const o1 = await acceptedOrder(t, r1, 300);
    const o2 = await acceptedOrder(t, r2, 300);
    t.clock.set(o1.dispatchAt);
    await moveRider(t, star.id, north(MG_ROAD, 100));
    await moveRider(t, backup.id, north(MG_ROAD, 1500));
    for (const id of [o1.orderId, o2.orderId])
      await t.deps.db.query(`UPDATE orders SET status = 'DISPATCHING' WHERE id = $1`, [id]);
    const engine = engineFor(t.deps);
    await Promise.all([engine.attempt(o1.orderId), engine.attempt(o2.orderId)]);
    const offered = [(await pending(o1.orderId))?.riderId, (await pending(o2.orderId))?.riderId].sort();
    expect(offered).toEqual([star.id, backup.id].sort());
  });

  it('decision latency p95 < 150 ms with 1,000 riders nearby (record value)', async () => {
    const r = await makeRestaurant(t);
    const { insertMany } = await import('../../src/db/bulk.ts');
    const ids = Array.from({ length: 1000 }, () => uuidv7());
    await insertMany(
      t.deps.db,
      'users',
      ['id', 'email', 'password_hash', 'role', 'name'],
      ids.map((id, i) => [id, `bulk${i}@t.local`, 'x', 'rider', 'Bulk']),
    );
    await insertMany(
      t.deps.db,
      'riders',
      ['id', 'vehicle'],
      ids.map((id) => [id, 'BIKE']),
    );
    const now = t.clock.now().getTime();
    const pipe = t.deps.redis.pipeline();
    ids.forEach((id, i) => {
      const p = north(MG_ROAD, (i % 50) * 40);
      pipe.geoadd(keys.ridersGeo(), p.lng + (i % 7) * 0.0003, p.lat, id);
      pipe.hset(keys.rider(id), {
        status: 'IDLE',
        lat: p.lat,
        lng: p.lng,
        last_ping_at: now,
        active_orders: 0,
        max_batch: 2,
        pending_offer_id: '',
        idle_since: now,
      });
    });
    await pipe.exec();
    const engine = engineFor(t.deps);
    const latencies: number[] = [];
    for (let i = 0; i < 20; i++) {
      const { orderId } = await acceptedOrder(t, r, 300);
      await t.deps.db.query(`UPDATE orders SET status = 'DISPATCHING' WHERE id = $1`, [orderId]);
      const started = performance.now();
      await engine.attempt(orderId);
      latencies.push(performance.now() - started);
    }
    latencies.sort((a, b) => a - b);
    const p95 = latencies[Math.floor(latencies.length * 0.95) - 1]!;
    console.log(`dispatch attempt p95 with 1000 riders: ${p95.toFixed(1)} ms (end-to-end incl. DB writes)`);
    expect(p95).toBeLessThan(150);
  });
});

describe('accept / decline / expiry (T16)', () => {
  async function offered() {
    const r = await makeRestaurant(t);
    const first = await makeOnlineRider(t, north(MG_ROAD, 300));
    const second = await makeOnlineRider(t, north(MG_ROAD, 900));
    const o = await acceptedOrder(t, r, 300); // dispatch immediately (ready soon)
    await runAt(o.dispatchAt, [
      { id: first.id, at: north(MG_ROAD, 300) },
      { id: second.id, at: north(MG_ROAD, 900) },
    ]);
    const offer = (await pending(o.orderId))!;
    const [winner, other] = offer.riderId === first.id ? [first, second] : [second, first];
    return { ...o, offer, winner, other, r };
  }

  it('accept → ASSIGNED, rider BUSY with 1 order, expiry job cancelled', async () => {
    const s = await offered();
    const res = await accept(s.winner, s.offer.id);
    expect(res.status).toBe(200);
    expect(await orderStatus(s.orderId)).toBe('ASSIGNED');
    expect(await t.deps.redis.hmget(keys.rider(s.winner.id), 'status', 'active_orders')).toEqual(['BUSY', '1']);
    expect(await t.deps.jobs.isScheduled(jobIds.offerExpiry(s.offer.id))).toBeNull();
  });

  it('invariant: INV-5 accept after expires_at → 410 even before the expiry job ran; replay with same key; other rider → 404', async () => {
    const s = await offered();
    const key = uuidv7();
    t.clock.advance(20_000);
    expect((await accept(s.winner, s.offer.id)).status).toBe(410);
    t.clock.advance(-20_000);
    const first = await accept(s.winner, s.offer.id, key);
    const replay = await accept(s.winner, s.offer.id, key);
    expect(replay.status).toBe(first.status);
    expect(replay.headers['idempotent-replayed']).toBe('true');
    expect((await accept(s.other, s.offer.id)).status).toBe(404);
  });

  it('10 parallel accepts of one offer → exactly one ASSIGNED', async () => {
    const s = await offered();
    const results = await Promise.all(Array.from({ length: 10 }, () => accept(s.winner, s.offer.id)));
    expect(results.filter((x) => x.status === 200)).toHaveLength(1);
    expect(await t.deps.redis.hget(keys.rider(s.winner.id), 'active_orders')).toBe('1');
  });

  it('decline → rider released and excluded, next candidate offered', async () => {
    const s = await offered();
    const res = await request(t.app)
      .post(api(`/rider/offers/${s.offer.id}/decline`))
      .set('authorization', `Bearer ${s.winner.token}`)
      .send({ reason: 'TOO_FAR' });
    expect(res.status).toBe(204);
    expect(await t.deps.redis.hget(keys.rider(s.winner.id), 'status')).toBe('IDLE');
    await t.runJobs();
    const next = (await pending(s.orderId))!;
    expect(next.riderId).toBe(s.other.id);
    const { rows } = await t.deps.db.query(`SELECT excluded_rider_ids FROM orders WHERE id = $1`, [s.orderId]);
    expect(rows[0].excluded_rider_ids).toEqual([s.winner.id]);
  });

  it('expiry releases the rider and offers the next one (DEMO-2); expiry after accept is a no-op', async () => {
    const s = await offered();
    await runAt(new Date(s.offer.expiresAt.getTime()), [{ id: s.other.id, at: north(MG_ROAD, 900) }]);
    expect((await dispatchRepo.findOffer(t.deps.db, s.offer.id))!.status).toBe('EXPIRED');
    await t.runJobs(); // dispatch-attempt scheduled "now"
    const next = (await pending(s.orderId))!;
    expect(next.riderId).toBe(s.other.id);
    expect((await accept(s.other, next.id)).status).toBe(200);
    await engineFor(t.deps).expire(next.id); // late job: must not undo the accept
    expect((await dispatchRepo.findOffer(t.deps.db, next.id))!.status).toBe('ACCEPTED');
  });

  it('worker killed mid-offer: the claimed expiry job is reaped after its lease and fires on the next worker (T36)', async () => {
    const s = await offered();
    t.clock.set(s.offer.expiresAt);
    // Worker A claims the due offer-expiry job and dies before finishing (handler never settles).
    const crashed = new JobScheduler(t.deps.redis, t.clock, silentLogger);
    let claimed!: () => void;
    const inHandler = new Promise<void>((r) => (claimed = r));
    void crashed.runDue({
      'offer-expiry': () => {
        claimed();
        return new Promise<void>(() => undefined);
      },
    });
    await inHandler;
    expect(await t.deps.redis.zscore('de:jobs:processing', jobIds.offerExpiry(s.offer.id))).not.toBeNull();
    expect((await dispatchRepo.findOffer(t.deps.db, s.offer.id))!.status).toBe('PENDING');
    // Worker B starts; once the 30 s lease has passed, the job is put back and runs.
    t.clock.advance(31_000);
    await moveRider(t, s.other.id, north(MG_ROAD, 900));
    await t.runJobs();
    expect((await dispatchRepo.findOffer(t.deps.db, s.offer.id))!.status).toBe('EXPIRED');
    await t.runJobs();
    expect((await pending(s.orderId))?.riderId).toBe(s.other.id);
  });

  it(`${MAX_ATTEMPTS} failed attempts → UNASSIGNABLE + alert + auto-retry; ops retry is audited`, async () => {
    const r = await makeRestaurant(t);
    const { orderId, dispatchAt } = await acceptedOrder(t, r, 300); // nobody online
    await runAt(dispatchAt);
    for (let i = 0; i < MAX_ATTEMPTS; i++) await runAt(new Date(t.clock.now().getTime() + 15_000));
    expect(await orderStatus(orderId)).toBe('UNASSIGNABLE');
    const alerts = await t.deps.db.query(`SELECT type FROM alerts WHERE order_id = $1`, [orderId]);
    expect(alerts.rows.map((a) => a.type)).toContain('ORDER_UNASSIGNABLE');
    expect(await t.deps.jobs.isScheduled(jobIds.dispatchAttempt(orderId))).not.toBeNull();

    const ops = await makeUser(t, 'ops');
    const res = await request(t.app)
      .post(api(`/ops/orders/${orderId}/retry-dispatch`))
      .set('authorization', `Bearer ${ops.token}`)
      .send({ reason: 'riders back online' });
    expect(res.status).toBe(202);
    expect(await orderStatus(orderId)).toBe('DISPATCHING');
    const audit = await t.deps.db.query(`SELECT action, reason FROM audit_log WHERE target_id = $1`, [orderId]);
    expect(audit.rows[0]).toEqual({ action: 'RETRY_DISPATCH', reason: 'riders back online' });
  });

  it('cancelling a DISPATCHING order withdraws the pending offer and frees the rider', async () => {
    const s = await offered();
    const res = await request(t.app)
      .post(api(`/orders/${s.orderId}/cancel`))
      .set('authorization', `Bearer ${s.r.owner.token}`)
      .send({ reason: 'out of stock' });
    expect(res.status).toBe(200);
    expect((await dispatchRepo.findOffer(t.deps.db, s.offer.id))!.status).toBe('CANCELLED');
    expect(await t.deps.redis.hget(keys.rider(s.winner.id), 'status')).toBe('IDLE');
  });

  it('GET /rider/offers/current shows the offer without the exact drop point', async () => {
    const s = await offered();
    const res = await request(t.app).get(api('/rider/offers/current')).set('authorization', `Bearer ${s.winner.token}`);
    expect(res.body).toMatchObject({ id: s.offer.id, orderId: s.orderId });
    expect(res.body.drop).toBeUndefined();
    expect(res.body.dropArea.approxDistanceM % 100).toBe(0);
  });
});

describe('ML ETA (T30)', () => {
  /** Runs `fn` with ML_ETA_ENABLED on and the given client, then restores both. */
  async function withMl(ml: AppDeps['ml'], fn: () => Promise<void>) {
    const saved = { settings: t.deps.settings, ml: t.deps.ml };
    t.deps.settings = { ...t.deps.settings, mlEtaEnabled: true };
    t.deps.ml = ml;
    try {
      await fn();
    } finally {
      Object.assign(t.deps, saved);
    }
  }

  it('flag on: pickup ETAs come from the model and the decision records its version', async () => {
    const fake = new FakeMlClient('eta-test-v7', 1.5);
    await withMl(fake, async () => {
      const r = await makeRestaurant(t);
      const rider = await makeOnlineRider(t, north(MG_ROAD, 800));
      const { orderId, dispatchAt } = await acceptedOrder(t, r);
      await runAt(dispatchAt, [{ id: rider.id, at: north(MG_ROAD, 800) }]);
      const [d] = await dispatchRepo.decisionsForOrder(t.deps.db, orderId);
      expect(d!.modelVersions.eta).toBe('eta-test-v7');
      expect(fake.etaCalls).toHaveLength(1);
      // Live features are sent (none recorded yet in this test DB → nulls, which the model treats as unknown).
      expect(fake.etaCalls[0]![0]).toMatchObject({ riderSpeed7d: null, citySpeed60m: null, zoneId: r.zoneId });
      expect(d!.candidates[0]!.etaPickupSec).toBe(Math.round(baselineEtaSec(fake.etaCalls[0]![0]!) * 1.5));
    });
  });

  it('dispatch > works with ML service down (unreachable service → heuristic, offer still sent)', async () => {
    const down = new HttpMlClient({
      baseUrl: 'http://127.0.0.1:9', // nothing listens on the discard port
      token: 'test-ml-token',
      timeoutMs: 150,
      clock: t.clock,
      metrics: t.deps.metrics,
      logger: t.deps.logger,
    });
    await withMl(down, async () => {
      const r = await makeRestaurant(t);
      const rider = await makeOnlineRider(t, north(MG_ROAD, 800));
      const { orderId, dispatchAt } = await acceptedOrder(t, r);
      await runAt(dispatchAt, [{ id: rider.id, at: north(MG_ROAD, 800) }]);
      const offer = await pending(orderId);
      expect(offer?.riderId).toBe(rider.id);
      const [d] = await dispatchRepo.decisionsForOrder(t.deps.db, orderId);
      expect(d).toMatchObject({ outcome: 'OFFERED', modelVersions: { eta: 'heuristic' } });
    });
  });
});
