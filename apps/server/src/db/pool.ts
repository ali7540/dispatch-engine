// Postgres connection pool + transaction helper.
// Repos accept a `Queryable` (the pool OR a transaction client) so the service decides
// whether several repo calls share one transaction.
import pg from 'pg';
import type { Pool, PoolClient, QueryResultRow } from 'pg';

export type { Pool, PoolClient };
export type Queryable = Pool | PoolClient;

export function createPool(connectionString: string, max = 20): Pool {
  const pool = new pg.Pool({ connectionString, max, idleTimeoutMillis: 30_000, connectionTimeoutMillis: 5_000 });
  // An idle client error must not crash the process; it is logged by the caller via pool.on('error').
  return pool;
}

/**
 * Run `fn` inside BEGIN/COMMIT. Any thrown error rolls back and is re-thrown.
 * Use for every multi-statement write (state change + outbox event, INV-4).
 */
export async function withTx<T>(pool: Pool, fn: (tx: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

/** Convenience: run a query and return rows typed as T. */
export async function many<T extends QueryResultRow>(db: Queryable, sql: string, params: unknown[] = []): Promise<T[]> {
  const res = await db.query<T>(sql, params);
  return res.rows;
}

/** Convenience: first row or null. */
export async function one<T extends QueryResultRow>(
  db: Queryable,
  sql: string,
  params: unknown[] = [],
): Promise<T | null> {
  const res = await db.query<T>(sql, params);
  return res.rows[0] ?? null;
}

/** Postgres error code for unique_violation — used to map to 409 CONFLICT. */
export const PG_UNIQUE_VIOLATION = '23505';
export function isUniqueViolation(err: unknown, constraint?: string): boolean {
  const e = err as { code?: string; constraint?: string };
  return e?.code === PG_UNIQUE_VIOLATION && (constraint === undefined || e.constraint === constraint);
}
