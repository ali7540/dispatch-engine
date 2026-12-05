// Redis sliding-window rate limiting (docs/API.md §1.6). Limits are keyed by authenticated USER ID
// (or IP / email for login & register), never shared between users (security.md → Abuse controls).
import type { Request, RequestHandler } from 'express';
import type { Redis } from 'ioredis';
import { keys } from '../redis/keys.ts';
import { evalScript, loadLua } from '../redis/client.ts';
import type { Clock } from './clock.ts';
import { AppError } from './errors.ts';
import { uuidv7 } from './ids.ts';

const SCRIPT = loadLua('rate-limit');

export interface LimitRule {
  bucket: string;
  limit: number;
  windowSec: number;
}

/** Central list of limits — keep in sync with docs/API.md §1.6. */
export const LIMITS = {
  loginPerIp: { bucket: 'login-ip', limit: 10, windowSec: 60 },
  loginPerEmail: { bucket: 'login-email', limit: 5, windowSec: 60 },
  registerPerIp: { bucket: 'register-ip', limit: 5, windowSec: 3600 },
  locationPerRider: { bucket: 'location', limit: 3, windowSec: 3 }, // ≈1/s with burst 3
  locationBatchPerRider: { bucket: 'location-batch', limit: 6, windowSec: 60 },
  orderCreatePerCustomer: { bucket: 'order-create', limit: 10, windowSec: 60 },
  generalPerUser: { bucket: 'general', limit: 300, windowSec: 60 },
} as const satisfies Record<string, LimitRule>;

/** Returns normally if allowed, otherwise throws 429 RATE_LIMITED with Retry-After. */
export async function enforceLimit(redis: Redis, clock: Clock, rule: LimitRule, subject: string): Promise<void> {
  const res = (await evalScript(
    redis,
    SCRIPT,
    1,
    keys.rateLimit(rule.bucket, subject),
    clock.now().getTime(),
    rule.windowSec * 1000,
    rule.limit,
    uuidv7(),
  )) as [number, number, number];
  if (res[0] !== 1) {
    const retryAfterSec = Math.max(1, Math.ceil(res[2] / 1000));
    throw new AppError(
      'RATE_LIMITED',
      'Too many requests, slow down',
      { bucket: rule.bucket, retryAfterSec },
      {
        'Retry-After': String(retryAfterSec),
      },
    );
  }
}

/** Middleware form: `rateLimit(deps, LIMITS.orderCreatePerCustomer, (req) => req.user!.id)`. */
export function rateLimit(
  deps: { redis: Redis; clock: Clock },
  rule: LimitRule,
  subjectOf: (req: Request) => string,
): RequestHandler {
  return async (req, _res, next) => {
    await enforceLimit(deps.redis, deps.clock, rule, subjectOf(req));
    next();
  };
}
