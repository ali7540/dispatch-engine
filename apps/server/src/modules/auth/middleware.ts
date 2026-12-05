// requireAuth: verifies the Bearer token and applies the general per-user rate limit.
// requireRole: route-level role check. Ownership is checked in services (security.md).
import type { RequestHandler } from 'express';
import type { Role } from '@de/shared';
import type { AppDeps } from '../../deps.ts';
import { AppError } from '../../lib/errors.ts';
import { LIMITS, enforceLimit } from '../../lib/rate-limit.ts';
import { verifyAccessToken } from './tokens.ts';

export interface AuthUser {
  id: string;
  role: Role;
  sessionId: string;
}

declare module 'express-serve-static-core' {
  interface Request {
    user?: AuthUser;
  }
}

/**
 * @param opts.generalLimit apply the general 300/min per-user limit (API §1.6 "everything else"). Routes with their
 *   own limit (location pings) pass false: their specific limit replaces the general one (T35).
 */
export function requireAuth(deps: AppDeps, opts: { generalLimit?: boolean } = {}): RequestHandler {
  const general = opts.generalLimit ?? true;
  return async (req, _res, next) => {
    const header = req.header('authorization');
    if (!header?.startsWith('Bearer ')) throw new AppError('UNAUTHENTICATED', 'Missing Bearer token');
    const claims = await verifyAccessToken(header.slice(7), deps.settings.jwtSecret, deps.clock.now());
    req.user = { id: claims.sub, role: claims.role, sessionId: claims.sid };
    if (general) await enforceLimit(deps.redis, deps.clock, LIMITS.generalPerUser, claims.sub);
    next();
  };
}

export function requireRole(...roles: Role[]): RequestHandler {
  return (req, _res, next) => {
    if (!req.user) throw new AppError('UNAUTHENTICATED', 'Not authenticated');
    if (!roles.includes(req.user.role))
      throw new AppError('FORBIDDEN', `This action requires role: ${roles.join(' or ')}`);
    next();
  };
}

/** Typed accessor for handlers that run after requireAuth. */
export function currentUser(req: { user?: AuthUser }): AuthUser {
  if (!req.user) throw new AppError('UNAUTHENTICATED', 'Not authenticated');
  return req.user;
}
