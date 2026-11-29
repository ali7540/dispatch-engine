// Redis client factory + Lua script loader.
// Lua scripts live in redis/lua/*.lua and are registered as custom commands (atomic on the server).
import { readFileSync } from 'node:fs';
import { Redis } from 'ioredis';

export type { Redis };

export function createRedis(url: string): Redis {
  return new Redis(url, { maxRetriesPerRequest: 3, enableReadyCheck: true, lazyConnect: false });
}

/** Read a Lua script from redis/lua/<name>.lua. */
export function loadLua(name: string): string {
  return readFileSync(new URL(`./lua/${name}.lua`, import.meta.url), 'utf8');
}

/**
 * Flush the CURRENT logical database — only allowed on db 15 (tests).
 * Guard against ever wiping dev data (docs/TESTING.md §4).
 */
export async function flushTestDb(redis: Redis): Promise<void> {
  const db = (redis.options.db ?? 0) as number;
  if (db !== 15) throw new Error(`Refusing to flush Redis db ${db}; only db 15 (tests) may be flushed`);
  await redis.flushdb();
}
