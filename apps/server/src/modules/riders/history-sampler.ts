// Stream consumer: stores at most one location-history row per rider every 30 s (T12 AC5).
// Uses an atomic Redis SET NX EX as the "has 30 s passed?" gate, so multiple workers never double-insert.
import type { Pool } from 'pg';
import type { Redis } from 'ioredis';
import type { StreamMessage } from '../../events/consumer.ts';
import { keys } from '../../redis/keys.ts';
import * as repo from './repo.ts';

export const HISTORY_SAMPLE_SEC = 30;

export function historySamplerHandler(deps: { db: Pool; redis: Redis }) {
  return async (msg: StreamMessage): Promise<void> => {
    const f = msg.fields;
    const riderId = f['riderId'];
    if (!riderId) return;
    const gate = await deps.redis.set(keys.lastHistorySample(riderId), '1', 'EX', HISTORY_SAMPLE_SEC, 'NX');
    if (gate !== 'OK') return; // sampled recently
    try {
      await repo.recordHistory(deps.db, {
        riderId,
        lat: Number(f['lat']),
        lng: Number(f['lng']),
        recordedAt: new Date(Number(f['recordedAt'])),
        speedMps: f['speedMps'] ? Number(f['speedMps']) : null,
        accuracyM: Number(f['accuracyM']),
      });
    } catch (err) {
      await deps.redis.del(keys.lastHistorySample(riderId)); // let the retry insert it
      throw err;
    }
  };
}
