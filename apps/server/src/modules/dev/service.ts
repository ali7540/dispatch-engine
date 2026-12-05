// Developer/simulator helpers (API.md §9). Only mounted when SIM_ENABLED=true and NODE_ENV≠production.
import type { Role } from '@de/shared';
import type { AppDeps } from '../../deps.ts';
import { many, withTx } from '../../db/pool.ts';
import { AppError } from '../../lib/errors.ts';
import { uuidv7 } from '../../lib/ids.ts';
import { issueAccessToken } from '../auth/tokens.ts';
import { allPassed, checkInvariants } from './invariants.ts';

/** Simulated users get long-lived tokens so a multi-hour live run never has to refresh thousands of sessions. */
export const SIM_TOKEN_TTL_SEC = 6 * 3600;

/** Tables emptied by /dev/sim/reset, children before parents (the app role has DELETE but not TRUNCATE). */
export const RESET_TABLES = [
  'eta_predictions',
  'offers',
  'dispatch_decisions',
  'order_events',
  'alerts',
  'idempotency_keys',
  'order_items',
  'orders',
  'rider_location_history',
  'rider_shifts',
  'sim_runs',
] as const;

/** Reset is destructive, so it only runs against a database whose name ends in `_dev`. */
export function isDevDatabase(databaseUrl: string): boolean {
  try {
    return /_dev$/.test(decodeURIComponent(new URL(databaseUrl).pathname.slice(1)));
  } catch {
    return false;
  }
}

export interface SimTokens {
  role: Role;
  expiresInSec: number;
  items: { userId: string; token: string; restaurantId?: string }[];
}

export function createDevService(deps: AppDeps) {
  const { db, redis, settings, clock } = deps;

  return {
    async tokens(role: 'rider' | 'restaurant' | 'customer', count: number): Promise<SimTokens> {
      const rows =
        role === 'rider'
          ? await many<{ id: string }>(db, `SELECT id FROM riders WHERE is_simulated ORDER BY id LIMIT $1`, [count])
          : role === 'restaurant'
            ? await many<{ id: string; restaurant_id: string }>(
                db,
                `SELECT u.id, r.id AS restaurant_id FROM users u JOIN restaurants r ON r.owner_user_id = u.id ORDER BY u.id LIMIT $1`,
                [count],
              )
            : await many<{ id: string }>(db, `SELECT id FROM users WHERE role = 'customer' ORDER BY id LIMIT $1`, [
                count,
              ]);
      const now = clock.now();
      const items = await Promise.all(
        rows.map(async (r) => ({
          userId: r.id,
          token: await issueAccessToken(
            { sub: r.id, role, sid: `sim-${uuidv7()}` },
            settings.jwtSecret,
            now,
            SIM_TOKEN_TTL_SEC,
          ),
          ...('restaurant_id' in r ? { restaurantId: (r as { restaurant_id: string }).restaurant_id } : {}),
        })),
      );
      return { role, expiresInSec: SIM_TOKEN_TTL_SEC, items };
    },

    async reset(): Promise<{ tables: number; redisKeys: number }> {
      if (!isDevDatabase(settings.databaseUrl))
        throw new AppError('FORBIDDEN', 'Reset only runs against a database whose name ends with _dev');
      await withTx(db, async (tx) => {
        for (const t of RESET_TABLES) await tx.query(`DELETE FROM ${t}`);
      });
      // Live rider state, offers' reservations, scheduled jobs and stream data all live under the de: prefix.
      let cursor = '0';
      let removed = 0;
      do {
        const [next, found] = await redis.scan(cursor, 'MATCH', 'de:*', 'COUNT', 1000);
        cursor = next;
        if (found.length) removed += await redis.unlink(...found);
      } while (cursor !== '0');
      return { tables: RESET_TABLES.length, redisKeys: removed };
    },

    async startRun(input: { scenario: string; seed: number; config: Record<string, unknown> }) {
      const id = uuidv7();
      const strategy =
        (await many<{ strategy: string }>(db, `SELECT strategy FROM dispatch_config ORDER BY version DESC LIMIT 1`))[0]
          ?.strategy ?? 'SMART';
      await db.query(
        `INSERT INTO sim_runs (id, mode, scenario, strategy, seed, config, started_at) VALUES ($1, 'live', $2, $3, $4, $5, $6)`,
        [id, input.scenario, strategy, input.seed, JSON.stringify(input.config), clock.now()],
      );
      return { id, strategy, startedAt: clock.now() };
    },

    async finishRun(id: string, metrics: Record<string, unknown>) {
      const run = (await many<{ started_at: Date }>(db, `SELECT started_at FROM sim_runs WHERE id = $1`, [id]))[0];
      if (!run) throw new AppError('NOT_FOUND', 'Simulation run not found');
      const finishedAt = clock.now();
      const invariants = await checkInvariants(db, run.started_at, finishedAt);
      const summary = await many<Record<string, string | null>>(
        db,
        `SELECT count(*) AS orders,
                count(*) FILTER (WHERE status = 'DELIVERED') AS delivered,
                count(*) FILTER (WHERE delivered_at > promised_at) AS late,
                percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM delivered_at - placed_at)) AS p50_delivery_sec
           FROM orders WHERE placed_at >= $1`,
        [run.started_at],
      );
      const all = { ...metrics, db: summary[0], invariants, invariantsPassed: allPassed(invariants) };
      await db.query(`UPDATE sim_runs SET metrics = $2, finished_at = $3 WHERE id = $1`, [
        id,
        JSON.stringify(all),
        finishedAt,
      ]);
      return { id, finishedAt, invariants, invariantsPassed: allPassed(invariants), db: summary[0] };
    },
  };
}
