// SQL for users and refresh tokens. Rows are mapped to camelCase objects here.
import type { Role } from '@de/shared';
import { one, type Queryable } from '../../db/pool.ts';

export interface UserRow {
  id: string;
  email: string;
  passwordHash: string;
  role: Role;
  name: string;
  disabledAt: Date | null;
  restaurantId: string | null;
}

const USER_COLUMNS = `u.id, u.email::text AS email, u.password_hash, u.role, u.name, u.disabled_at,
  (SELECT r.id FROM restaurants r WHERE r.owner_user_id = u.id) AS restaurant_id`;

type RawUser = {
  id: string;
  email: string;
  password_hash: string;
  role: Role;
  name: string;
  disabled_at: Date | null;
  restaurant_id: string | null;
};
const mapUser = (r: RawUser): UserRow => ({
  id: r.id,
  email: r.email,
  passwordHash: r.password_hash,
  role: r.role,
  name: r.name,
  disabledAt: r.disabled_at,
  restaurantId: r.restaurant_id,
});

export async function findUserByEmail(db: Queryable, email: string): Promise<UserRow | null> {
  const r = await one<RawUser>(db, `SELECT ${USER_COLUMNS} FROM users u WHERE u.email = $1`, [email]);
  return r && mapUser(r);
}

export async function findUserById(db: Queryable, id: string): Promise<UserRow | null> {
  const r = await one<RawUser>(db, `SELECT ${USER_COLUMNS} FROM users u WHERE u.id = $1`, [id]);
  return r && mapUser(r);
}

export async function insertUser(
  db: Queryable,
  u: {
    id: string;
    email: string;
    passwordHash: string;
    role: Role;
    name: string;
    phone: string | null;
    createdAt: Date;
  },
): Promise<void> {
  await db.query(
    `INSERT INTO users (id, email, password_hash, role, name, phone, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [u.id, u.email, u.passwordHash, u.role, u.name, u.phone, u.createdAt],
  );
}

export interface RefreshRow {
  id: string;
  userId: string;
  familyId: string;
  expiresAt: Date;
  revokedAt: Date | null;
}

export async function insertRefreshToken(
  db: Queryable,
  t: {
    id: string;
    userId: string;
    familyId: string;
    tokenHash: Buffer;
    expiresAt: Date;
    userAgent: string | null;
    createdAt: Date;
  },
): Promise<void> {
  await db.query(
    `INSERT INTO refresh_tokens (id, user_id, family_id, token_hash, expires_at, user_agent, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [t.id, t.userId, t.familyId, t.tokenHash, t.expiresAt, t.userAgent?.slice(0, 200) ?? null, t.createdAt],
  );
}

/**
 * Atomically consume a refresh token: marks it revoked (replaced by `replacedBy`) only if it is
 * still active. Returns the row if THIS call consumed it, null otherwise (already used / unknown).
 * The conditional UPDATE is what makes concurrent refreshes safe (only one wins).
 */
export async function consumeRefreshToken(
  db: Queryable,
  tokenHash: Buffer,
  replacedBy: string,
  now: Date,
): Promise<RefreshRow | null> {
  const r = await one<{ id: string; user_id: string; family_id: string; expires_at: Date; revoked_at: Date | null }>(
    db,
    `UPDATE refresh_tokens SET revoked_at = $3, replaced_by = $2
      WHERE token_hash = $1 AND revoked_at IS NULL AND expires_at > $3
      RETURNING id, user_id, family_id, expires_at, revoked_at`,
    [tokenHash, replacedBy, now],
  );
  return r && { id: r.id, userId: r.user_id, familyId: r.family_id, expiresAt: r.expires_at, revokedAt: r.revoked_at };
}

/** Look up a token regardless of state (used to detect reuse of an already-rotated token). */
export async function findRefreshByHash(db: Queryable, tokenHash: Buffer): Promise<RefreshRow | null> {
  const r = await one<{ id: string; user_id: string; family_id: string; expires_at: Date; revoked_at: Date | null }>(
    db,
    `SELECT id, user_id, family_id, expires_at, revoked_at FROM refresh_tokens WHERE token_hash = $1`,
    [tokenHash],
  );
  return r && { id: r.id, userId: r.user_id, familyId: r.family_id, expiresAt: r.expires_at, revokedAt: r.revoked_at };
}

export async function revokeFamily(db: Queryable, familyId: string, now: Date): Promise<void> {
  await db.query(`UPDATE refresh_tokens SET revoked_at = $2 WHERE family_id = $1 AND revoked_at IS NULL`, [
    familyId,
    now,
  ]);
}
