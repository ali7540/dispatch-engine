// Writes a SeedWorld into Postgres. Idempotent: fixed ids + ON CONFLICT DO NOTHING, so running
// `make seed` twice gives identical data (T04 AC4). Never deletes anything.
import type { Pool } from 'pg';
import { insertMany } from '../bulk.ts';
import { withTx } from '../pool.ts';
import { pointEwkt, polygonEwkt } from '../../lib/geo-sql.ts';
import type { SeedWorld } from './world.ts';

export interface SeedCounts {
  zones: number;
  users: number;
  restaurants: number;
  menuItems: number;
  riders: number;
}

/**
 * @param passwordHash one argon2id hash reused for every demo account (hashing 2,000+ passwords
 *   individually would take minutes; acceptable for local demo data only).
 */
export async function seedWorld(pool: Pool, world: SeedWorld, passwordHash: string): Promise<SeedCounts> {
  const skip = 'ON CONFLICT (id) DO NOTHING';
  await withTx(pool, async (tx) => {
    await insertMany(
      tx,
      'zones',
      ['id', 'name', 'boundary'],
      world.zones.map((z) => [z.id, z.name, polygonEwkt(z.ring)]),
      { onConflict: skip },
    );
    await insertMany(
      tx,
      'users',
      ['id', 'email', 'password_hash', 'role', 'name'],
      world.users.map((u) => [u.id, u.email, passwordHash, u.role, u.name]),
      { onConflict: skip },
    );
    await insertMany(
      tx,
      'restaurants',
      ['id', 'owner_user_id', 'name', 'location', 'zone_id', 'address_text', 'default_prep_sec'],
      world.restaurants.map((r) => [r.id, r.ownerId, r.name, pointEwkt(r.location), r.zoneId, r.address, r.prepSec]),
      { onConflict: skip },
    );
    await insertMany(
      tx,
      'menu_items',
      ['id', 'restaurant_id', 'name', 'price_paise'],
      world.menuItems.map((m) => [m.id, m.restaurantId, m.name, m.pricePaise]),
      { onConflict: skip },
    );
    await insertMany(
      tx,
      'riders',
      ['id', 'vehicle', 'home_zone_id', 'max_batch', 'is_simulated'],
      world.riders.map((r) => [r.id, r.vehicle, r.homeZoneId, r.maxBatch, r.isSimulated]),
      { onConflict: skip },
    );
  });
  const { rows } = await pool.query<{
    zones: number;
    users: number;
    restaurants: number;
    menu_items: number;
    riders: number;
  }>(`
    SELECT (SELECT count(*) FROM zones)::int AS zones, (SELECT count(*) FROM users)::int AS users,
           (SELECT count(*) FROM restaurants)::int AS restaurants, (SELECT count(*) FROM menu_items)::int AS menu_items,
           (SELECT count(*) FROM riders)::int AS riders`);
  const c = rows[0]!;
  return { zones: c.zones, users: c.users, restaurants: c.restaurants, menuItems: c.menu_items, riders: c.riders };
}
