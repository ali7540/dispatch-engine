// T36: delayed-job scheduler edge cases (ADR-0013) and the once-per-period guard for periodic worker jobs.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MAX_JOB_ATTEMPTS } from '../../src/jobs/scheduler.ts';
import { runOncePerPeriod } from '../../src/redis/lock.ts';
import { createTestContext, type TestContext } from '../helpers/deps.ts';

let t: TestContext;
beforeAll(async () => {
  t = await createTestContext();
});
beforeEach(() => t.reset());
afterAll(() => t.close());

describe('job scheduler', () => {
  it('a failing job is retried with backoff and keeps its data', async () => {
    const seen: number[] = [];
    await t.deps.jobs.schedule('dispatch-trigger', 'j1', t.clock.now(), { orderId: 'o1' });
    const fail = async (job: { attempts: number }) => {
      seen.push(job.attempts);
      throw new Error('boom');
    };
    expect(await t.deps.jobs.runDue({ 'dispatch-trigger': fail })).toBe(0);
    expect((await t.deps.jobs.isScheduled('j1'))?.getTime()).toBe(t.clock.now().getTime() + 1000);
    t.clock.advance(1000);
    await t.deps.jobs.runDue({ 'dispatch-trigger': fail });
    expect(seen).toEqual([0, 1]);
  });

  it('regression: E019 a failing run does not overwrite a newer schedule of the same id', async () => {
    const later = new Date(t.clock.now().getTime() + 60_000);
    await t.deps.jobs.schedule('dispatch-trigger', 'j1', t.clock.now(), { orderId: 'old' });
    const seen: string[] = [];
    await t.deps.jobs.runDue({
      'dispatch-trigger': async (job) => {
        seen.push(String(job.data['orderId']));
        if (job.data['orderId'] === 'old') {
          // e.g. a prep-time change reschedules the trigger while the old run is failing
          await t.deps.jobs.schedule('dispatch-trigger', 'j1', later, { orderId: 'new' });
          throw new Error('boom');
        }
      },
    });
    expect((await t.deps.jobs.isScheduled('j1'))?.getTime()).toBe(later.getTime());
    t.clock.set(later);
    await t.deps.jobs.runDue({
      'dispatch-trigger': async (job) => void seen.push(String(job.data['orderId'])),
    });
    expect(seen).toEqual(['old', 'new']);
  });

  it('a job moved to the dead list after the last attempt keeps a newer schedule of the same id', async () => {
    await t.deps.jobs.schedule('dispatch-trigger', 'j1', t.clock.now(), { orderId: 'old' }, MAX_JOB_ATTEMPTS - 1);
    const later = new Date(t.clock.now().getTime() + 5000);
    await t.deps.jobs.runDue({
      'dispatch-trigger': async () => {
        await t.deps.jobs.schedule('dispatch-trigger', 'j1', later, { orderId: 'new' });
        throw new Error('boom');
      },
    });
    expect(await t.deps.redis.llen('de:jobs:dead')).toBe(1);
    t.clock.set(later);
    const seen: string[] = [];
    await t.deps.jobs.runDue({ 'dispatch-trigger': async (job) => void seen.push(String(job.data['orderId'])) });
    expect(seen).toEqual(['new']);
  });
});

describe('runOncePerPeriod (review R2 #8)', () => {
  it('regression: E020 two workers ticking at the same time run the job once', async () => {
    let runs = 0;
    const job = async () => {
      runs++;
    };
    const results = await Promise.all([
      runOncePerPeriod(t.deps.redis, 'sweeper', 10_000, job),
      runOncePerPeriod(t.deps.redis, 'sweeper', 10_000, job),
    ]);
    expect(results.sort()).toEqual([false, true]);
    expect(runs).toBe(1);
  });

  it('the claim expires before the next period so the job runs again', async () => {
    expect(await runOncePerPeriod(t.deps.redis, 'sweeper', 1000, async () => undefined)).toBe(true);
    const ttl = await t.deps.redis.pttl('de:lock:sweeper');
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(900);
  });
});
