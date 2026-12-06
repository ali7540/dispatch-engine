// Tiny durable delayed-job scheduler on Redis (ADR-0013, replaces BullMQ from ADR-0004).
//   schedule(id, runAt)  → ZADD de:jobs:due (same id = replace, so ids double as dedupe keys)
//   runDue(now)          → claim due jobs (lease), run handler, ack; failures retry with backoff
//   crash safety         → expired leases are reaped back to "due"
// Takes the time from the injected Clock, so tests can fast-forward instead of sleeping.
import type { Redis } from 'ioredis';
import type { Logger } from '../config/logger.ts';
import type { Clock } from '../lib/clock.ts';
import { evalScript, loadLua } from '../redis/client.ts';

const CLAIM = loadLua('jobs-claim');
const REAP = loadLua('jobs-reap');
const RETRY = loadLua('jobs-retry');
const K = { due: 'de:jobs:due', processing: 'de:jobs:processing', data: 'de:jobs:data', dead: 'de:jobs:dead' } as const;

export type JobName = 'dispatch-trigger' | 'dispatch-attempt' | 'offer-expiry';

export interface Job<T = Record<string, unknown>> {
  id: string;
  name: JobName;
  data: T;
  attempts: number;
}

export type JobHandler = (job: Job) => Promise<void>;

export const MAX_JOB_ATTEMPTS = 5;
const LEASE_MS = 30_000;

export class JobScheduler {
  constructor(
    private readonly redis: Redis,
    private readonly clock: Clock,
    private readonly logger: Logger,
  ) {}

  /** Schedule (or reschedule) job `id`. Scheduling the same id again replaces the old run time and data. */
  async schedule(name: JobName, id: string, runAt: Date, data: Record<string, unknown>, attempts = 0): Promise<void> {
    await this.redis
      .multi()
      .hset(K.data, id, JSON.stringify({ name, data, attempts }))
      .zadd(K.due, runAt.getTime(), id)
      .exec();
  }

  async cancel(id: string): Promise<void> {
    await this.redis.multi().zrem(K.due, id).hdel(K.data, id).exec();
  }

  async isScheduled(id: string): Promise<Date | null> {
    const score = await this.redis.zscore(K.due, id);
    return score === null ? null : new Date(Number(score));
  }

  /** Run every job due at the clock's current time. Returns how many ran successfully. */
  async runDue(handlers: Partial<Record<JobName, JobHandler>>, max = 100): Promise<number> {
    const now = this.clock.now().getTime();
    await evalScript(this.redis, REAP, 2, K.due, K.processing, now);
    const flat = (await evalScript(this.redis, CLAIM, 3, K.due, K.processing, K.data, now, max, LEASE_MS)) as string[];
    let ok = 0;
    for (let i = 0; i < flat.length; i += 2) {
      const id = flat[i]!;
      const raw = flat[i + 1];
      if (!raw) {
        await this.redis.zrem(K.processing, id); // cancelled meanwhile
        continue;
      }
      const { name, data, attempts } = JSON.parse(raw) as {
        name: JobName;
        data: Record<string, unknown>;
        attempts: number;
      };
      const handler = handlers[name];
      try {
        if (!handler) throw new Error(`no handler for job ${name}`);
        await handler({ id, name, data, attempts });
        await this.ack(id, raw);
        ok++;
      } catch (err) {
        await this.redis.zrem(K.processing, id);
        if (attempts + 1 >= MAX_JOB_ATTEMPTS) {
          this.logger.error({ err, id, name }, 'job failed permanently; moved to dead list');
          await this.redis.rpush(K.dead, JSON.stringify({ id, name, data, error: String(err) }));
          await this.ack(id, raw); // keeps a newer schedule of the same id, like a successful run
        } else {
          const backoffMs = 1000 * 2 ** attempts;
          // Only if nobody rescheduled this id while it ran; a newer schedule wins (review R2 #6).
          const retried = await evalScript(
            this.redis,
            RETRY,
            2,
            K.due,
            K.data,
            id,
            raw,
            JSON.stringify({ name, data, attempts: attempts + 1 }),
            now + backoffMs,
          );
          this.logger.warn({ err, id, name, attempts, retried: retried === 1 }, 'job failed; retrying');
        }
      }
    }
    return ok;
  }

  /** Remove from processing; drop the data only if nobody rescheduled the same id while we ran. */
  private async ack(id: string, rawWeRan: string): Promise<void> {
    await this.redis.zrem(K.processing, id);
    const [current, due] = await Promise.all([this.redis.hget(K.data, id), this.redis.zscore(K.due, id)]);
    if (due === null && current === rawWeRan) await this.redis.hdel(K.data, id);
  }

  /** Poll loop for the worker. Returns stop(). */
  start(handlers: Partial<Record<JobName, JobHandler>>, intervalMs = 200): () => Promise<void> {
    let running = true;
    const loop = (async () => {
      while (running) {
        try {
          const n = await this.runDue(handlers);
          if (n === 0) await new Promise((r) => setTimeout(r, intervalMs));
        } catch (err) {
          this.logger.error({ err }, 'job loop error');
          await new Promise((r) => setTimeout(r, 1000));
        }
      }
    })();
    return async () => {
      running = false;
      await loop;
    };
  }
}

/** Deterministic job ids (dedupe keys). */
export const jobIds = {
  dispatchTrigger: (orderId: string) => `dispatch-trigger:${orderId}`,
  dispatchAttempt: (orderId: string) => `dispatch-attempt:${orderId}`,
  offerExpiry: (offerId: string) => `offer-expiry:${offerId}`,
};
