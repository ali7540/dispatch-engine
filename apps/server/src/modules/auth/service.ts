// Auth business logic: register, login, refresh (rotation + reuse detection), logout.
import type { PublicUser, RegisterRequest, LoginRequest } from '@de/shared';
import type { AppDeps } from '../../deps.ts';
import { isUniqueViolation } from '../../db/pool.ts';
import { AppError } from '../../lib/errors.ts';
import { uuidv7 } from '../../lib/ids.ts';
import { getDummyHash, hashPassword, verifyPassword } from '../../lib/password.ts';
import * as repo from './repo.ts';
import { hashRefreshToken, issueAccessToken, newRefreshToken } from './tokens.ts';

/** A refresh token reused within this window after rotation is treated as a harmless race (two tabs). */
const ROTATION_GRACE_MS = 10_000;

export interface Session {
  user: PublicUser;
  accessToken: string;
  refreshToken: string;
  refreshExpiresAt: Date;
}

export const toPublicUser = (u: repo.UserRow): PublicUser => ({
  id: u.id,
  email: u.email,
  name: u.name,
  role: u.role,
  ...(u.restaurantId ? { restaurantId: u.restaurantId } : {}),
  ...(u.role === 'rider' ? { riderId: u.id } : {}),
});

export function createAuthService(deps: AppDeps) {
  const { db, clock, settings } = deps;

  async function startSession(
    user: repo.UserRow,
    userAgent: string | null,
    familyId = uuidv7(clock.now().getTime()),
    refreshId = uuidv7(clock.now().getTime()),
  ): Promise<Session> {
    const now = clock.now();
    const refreshToken = newRefreshToken();
    const refreshExpiresAt = new Date(now.getTime() + settings.refreshTokenTtlDays * 86_400_000);
    await repo.insertRefreshToken(db, {
      id: refreshId,
      userId: user.id,
      familyId,
      tokenHash: hashRefreshToken(refreshToken),
      expiresAt: refreshExpiresAt,
      userAgent,
      createdAt: now,
    });
    const accessToken = await issueAccessToken(
      { sub: user.id, role: user.role, sid: familyId },
      settings.jwtSecret,
      now,
      settings.accessTokenTtlSec,
    );
    return { user: toPublicUser(user), accessToken, refreshToken, refreshExpiresAt };
  }

  return {
    /** Self-registration is for customers only; other roles come from seeds/ops (FR-AUTH-1). */
    async register(input: RegisterRequest, userAgent: string | null): Promise<Session> {
      const id = uuidv7(clock.now().getTime());
      try {
        await repo.insertUser(db, {
          id,
          email: input.email.toLowerCase(),
          passwordHash: await hashPassword(input.password),
          role: 'customer',
          name: input.name,
          phone: input.phone ?? null,
          createdAt: clock.now(),
        });
      } catch (err) {
        if (isUniqueViolation(err)) throw new AppError('CONFLICT', 'An account with this email already exists');
        throw err;
      }
      const user = await repo.findUserById(db, id);
      return startSession(user!, userAgent);
    },

    /** Same error for unknown email and wrong password; same work done in both cases (no timing leak). */
    async login(input: LoginRequest, userAgent: string | null): Promise<Session> {
      const user = await repo.findUserByEmail(db, input.email.toLowerCase());
      const valid = await verifyPassword(user?.passwordHash ?? (await getDummyHash()), input.password);
      if (!user || !valid || user.disabledAt) throw new AppError('UNAUTHENTICATED', 'Invalid email or password');
      return startSession(user, userAgent);
    },

    /** Rotate: the old token is consumed atomically and a new one is issued in the same family. */
    async refresh(refreshToken: string | undefined, userAgent: string | null): Promise<Session> {
      if (!refreshToken) throw new AppError('UNAUTHENTICATED', 'Missing refresh token');
      const hash = hashRefreshToken(refreshToken);
      const now = clock.now();
      const newId = uuidv7(now.getTime());
      const consumed = await repo.consumeRefreshToken(db, hash, newId, now);

      if (!consumed) {
        const existing = await repo.findRefreshByHash(db, hash);
        const recentlyRotated = existing?.revokedAt && now.getTime() - existing.revokedAt.getTime() < ROTATION_GRACE_MS;
        if (existing && existing.revokedAt && !recentlyRotated) {
          // Reuse of an old token = likely theft. Kill the whole session family (ADR-0006).
          await repo.revokeFamily(db, existing.familyId, now);
          deps.logger.warn({ familyId: existing.familyId }, 'refresh token reuse detected; session revoked');
        }
        throw new AppError('UNAUTHENTICATED', 'Refresh token is invalid or already used');
      }

      const user = await repo.findUserById(db, consumed.userId);
      if (!user || user.disabledAt) throw new AppError('UNAUTHENTICATED', 'Account disabled');
      // The consumed row already points at newId (replaced_by), so the rotation chain is traceable.
      return startSession(user, userAgent, consumed.familyId, newId);
    },

    async logout(familyId: string): Promise<void> {
      await repo.revokeFamily(db, familyId, clock.now());
    },

    async me(userId: string): Promise<PublicUser> {
      const u = await repo.findUserById(db, userId);
      if (!u) throw new AppError('UNAUTHENTICATED', 'User no longer exists');
      return toPublicUser(u);
    },
  };
}

export type AuthService = ReturnType<typeof createAuthService>;
