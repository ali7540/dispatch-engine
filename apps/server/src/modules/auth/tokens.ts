// Access tokens (short-lived JWT) and refresh tokens (random, stored hashed) — ADR-0006.
import { createHash, randomBytes } from 'node:crypto';
import { SignJWT, jwtVerify } from 'jose';
import type { Role } from '@de/shared';
import { ROLES } from '@de/shared';
import { AppError } from '../../lib/errors.ts';

export interface AccessClaims {
  sub: string; // user id
  role: Role;
  sid: string; // session (refresh token family) id
}

const key = (secret: string) => new TextEncoder().encode(secret);

export async function issueAccessToken(
  claims: AccessClaims,
  secret: string,
  now: Date,
  ttlSec: number,
): Promise<string> {
  const iat = Math.floor(now.getTime() / 1000);
  return new SignJWT({ role: claims.role, sid: claims.sid })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(claims.sub)
    .setIssuedAt(iat)
    .setExpirationTime(iat + ttlSec)
    .sign(key(secret));
}

/** Verifies signature + expiry against the injected clock. Throws 401 on any problem. */
export async function verifyAccessToken(token: string, secret: string, now: Date): Promise<AccessClaims> {
  try {
    const { payload } = await jwtVerify(token, key(secret), { algorithms: ['HS256'], currentDate: now });
    const role = payload['role'];
    const sid = payload['sid'];
    if (typeof payload.sub !== 'string' || typeof sid !== 'string' || !ROLES.includes(role as Role)) {
      throw new Error('bad claims');
    }
    return { sub: payload.sub, role: role as Role, sid };
  } catch {
    throw new AppError('UNAUTHENTICATED', 'Invalid or expired access token');
  }
}

/** 32 random bytes, URL-safe. Only its SHA-256 hash is stored. */
export const newRefreshToken = (): string => randomBytes(32).toString('base64url');
export const hashRefreshToken = (token: string): Buffer => createHash('sha256').update(token).digest();

export const REFRESH_COOKIE = 'de_rt';
export const REFRESH_COOKIE_PATH = '/api/v1/auth';
