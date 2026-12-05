// Redis client factory + Lua script loader.
// Lua scripts live in redis/lua/*.lua and are registered as custom commands (atomic on the server).
import { createHash } from 'node:crypto';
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

const shaOf = new Map<string, string>();

/**
 * Runs a Lua script by its SHA1 (EVALSHA), so the script text is not sent and hashed on every call; on NOSCRIPT
 * (Redis restarted or flushed its script cache) it falls back to EVAL once, which also re-caches it. T35: the
 * location ingest path made several script calls per request.
 */
export async function evalScript(
  redis: Redis,
  script: string,
  numKeys: number,
  ...args: (string | number)[]
): Promise<unknown> {
  let sha = shaOf.get(script);
  if (!sha) {
    sha = createHash('sha1').update(script).digest('hex');
    shaOf.set(script, sha);
  }
  try {
    return await redis.evalsha(sha, numKeys, ...args);
  } catch (err) {
    if (!(err instanceof Error) || !err.message.startsWith('NOSCRIPT')) throw err;
    return redis.eval(script, numKeys, ...args);
  }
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
