// Rider staleness sweeper (DISPATCH_ENGINE §9), run every 10 s by the worker:
//   GPS silent > 120 s → rider goes OFFLINE and hands back their work (modules/dispatch/rider-work.ts).
import type { AppDeps } from '../deps.ts';
import { many, withTx } from '../db/pool.ts';
import { RIDER_OFFLINE_SEC } from '../domain/dispatch/config.ts';
import { insertEvent } from '../events/outbox.ts';
import type { DispatchEngine } from '../modules/dispatch/engine.ts';
import { releaseRiderWork } from '../modules/dispatch/rider-work.ts';
import { setOffline } from '../modules/riders/live-state.ts';
import { keys } from '../redis/keys.ts';

export async function sweepStaleRiders(deps: AppDeps, engine: DispatchEngine): Promise<string[]> {
  const now = deps.clock.now();
  const riders = await many<{ id: string; shift_id: string | null; started_at: Date | null }>(
    deps.db,
    `SELECT r.id, s.id AS shift_id, s.started_at FROM riders r
       LEFT JOIN rider_shifts s ON s.rider_id = r.id AND s.ended_at IS NULL
      WHERE r.live_status <> 'OFFLINE'`,
  );
  if (riders.length === 0) return [];
  const pipe = deps.redis.pipeline();
  for (const r of riders) pipe.hget(keys.rider(r.id), 'last_ping_at');
  const pings = (await pipe.exec()) ?? [];

  const lost: string[] = [];
  for (const [i, r] of riders.entries()) {
    // Silence is measured from the later of the last ping and the shift start (a fresh shift gets the full grace period).
    const last = Math.max(Number(pings[i]?.[1] ?? 0) || 0, r.started_at?.getTime() ?? 0);
    if (now.getTime() - last <= RIDER_OFFLINE_SEC * 1000) continue;
    lost.push(r.id);

    await releaseRiderWork(deps, engine, r.id, { kind: 'GPS_LOST' });
    await withTx(deps.db, async (tx) => {
      await tx.query(`UPDATE riders SET live_status = 'OFFLINE' WHERE id = $1`, [r.id]);
      if (r.shift_id)
        await tx.query(`UPDATE rider_shifts SET ended_at = $2 WHERE id = $1 AND ended_at IS NULL`, [r.shift_id, now]);
      await insertEvent(tx, {
        aggregateType: 'rider',
        aggregateId: r.id,
        type: 'rider.went_offline',
        payload: { lastPingAt: last },
        at: now,
      });
    });
    await setOffline(deps.redis, r.id);
    deps.logger.warn(
      { riderId: r.id, silentSec: Math.round((now.getTime() - last) / 1000) },
      'rider went offline (stale GPS)',
    );
  }
  return lost;
}
