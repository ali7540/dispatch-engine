// Idempotency-Key support (docs/API.md §1.4). Wraps a handler so that retrying the same request
// (same user + key + body) replays the first response instead of doing the work twice.
//
//   1st request: INSERT key (status NULL = "in progress") → run handler → store status + body
//   retry:       same hash → replay stored response (header Idempotent-Replayed: true)
//   different body with same key → 422 IDEMPOTENCY_KEY_REUSED
//   retry while 1st still running → 409 CONFLICT
import { createHash } from 'node:crypto';
import type { Request, Response } from 'express';
import type { Pool } from 'pg';
import type { Clock } from './clock.ts';
import { AppError } from './errors.ts';
import { isUuid } from './ids.ts';

const TTL_MS = 24 * 3600 * 1000;

export interface IdempotentResult {
  status: number;
  body: unknown;
}

const stableHash = (route: string, body: unknown) =>
  createHash('sha256')
    .update(route)
    .update(JSON.stringify(body ?? {}))
    .digest();

export async function withIdempotency(
  deps: { db: Pool; clock: Clock },
  req: Request,
  res: Response,
  userId: string,
  handler: () => Promise<IdempotentResult>,
): Promise<void> {
  const key = req.header('idempotency-key');
  if (!key || !isUuid(key)) throw new AppError('VALIDATION_ERROR', 'Idempotency-Key header (UUID) is required');
  const route = `${req.method} ${req.baseUrl}${req.route?.path ?? req.path}`;
  const hash = stableHash(route, req.body);
  const now = deps.clock.now();

  // Claim the key. If another row exists (and isn't expired), inspect it instead.
  const claimed = await deps.db.query(
    `INSERT INTO idempotency_keys (user_id, key, route, request_hash, created_at, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (user_id, key) DO UPDATE
       SET route = EXCLUDED.route, request_hash = EXCLUDED.request_hash, status_code = NULL,
           response_body = NULL, created_at = EXCLUDED.created_at, expires_at = EXCLUDED.expires_at
       WHERE idempotency_keys.expires_at <= EXCLUDED.created_at
     RETURNING user_id`,
    [userId, key, route, hash, now, new Date(now.getTime() + TTL_MS)],
  );

  if (claimed.rowCount === 0) {
    const { rows } = await deps.db.query<{ request_hash: Buffer; status_code: number | null; response_body: unknown }>(
      `SELECT request_hash, status_code, response_body FROM idempotency_keys WHERE user_id = $1 AND key = $2`,
      [userId, key],
    );
    const existing = rows[0]!;
    if (!existing.request_hash.equals(hash)) {
      throw new AppError('IDEMPOTENCY_KEY_REUSED', 'This Idempotency-Key was already used for a different request');
    }
    if (existing.status_code === null)
      throw new AppError('CONFLICT', 'A request with this Idempotency-Key is still in progress');
    res.setHeader('Idempotent-Replayed', 'true');
    res.status(existing.status_code).json(existing.response_body);
    return;
  }

  try {
    const result = await handler();
    await deps.db.query(
      `UPDATE idempotency_keys SET status_code = $3, response_body = $4 WHERE user_id = $1 AND key = $2`,
      [userId, key, result.status, JSON.stringify(result.body)],
    );
    res.status(result.status).json(result.body);
  } catch (err) {
    // Failed requests may be retried with the same key: release it. (Domain errors are not cached.)
    await deps.db.query(`DELETE FROM idempotency_keys WHERE user_id = $1 AND key = $2`, [userId, key]);
    throw err;
  }
}
