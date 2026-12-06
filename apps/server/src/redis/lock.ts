// "Once per period across all workers" guard for periodic worker jobs (review R2 #8, T36). With several worker
// instances each one ticks its own setInterval; the first to SET NX the period key runs, the others skip. The key
// is not deleted after the run: it expires after LEASE_FRACTION of the period, so a crashed holder blocks the job
// for at most one period and the holder's own next tick (never early) finds the key gone.
import type { Redis } from 'ioredis';
import { keys } from './keys.ts';

/** < 1 so the holder's next tick, which timers can only delay, always finds the previous claim expired. */
const LEASE_FRACTION = 0.9;

export async function runOncePerPeriod(
  redis: Redis,
  job: string,
  periodMs: number,
  fn: () => Promise<unknown>,
): Promise<boolean> {
  const got = await redis.set(keys.runLock(job), '1', 'PX', Math.floor(periodMs * LEASE_FRACTION), 'NX');
  if (got !== 'OK') return false;
  await fn();
  return true;
}
