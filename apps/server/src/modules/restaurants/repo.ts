// SQL for restaurants and menu items.
import type { LatLng } from '../../domain/geo.ts';
import { many, one, type Queryable } from '../../db/pool.ts';
import { latLngSql, pointEwkt } from '../../lib/geo-sql.ts';

export interface RestaurantRow {
  id: string;
  ownerUserId: string;
  name: string;
  location: LatLng;
  zoneId: string;
  address: string;
  isOpen: boolean;
  defaultPrepSec: number;
  avgPrepSec: number | null;
}

export interface MenuItemRow {
  id: string;
  restaurantId: string;
  name: string;
  pricePaise: number;
  isAvailable: boolean;
}

type RawRestaurant = {
  id: string;
  owner_user_id: string;
  name: string;
  loc_lat: number;
  loc_lng: number;
  zone_id: string;
  address_text: string;
  is_open: boolean;
  default_prep_sec: number;
  avg_prep_sec: number | null;
};
const COLS = `r.id, r.owner_user_id, r.name, ${latLngSql('r.location', 'loc')}, r.zone_id, r.address_text, r.is_open,
  r.default_prep_sec, r.avg_prep_sec`;
const mapRestaurant = (r: RawRestaurant): RestaurantRow => ({
  id: r.id,
  ownerUserId: r.owner_user_id,
  name: r.name,
  location: { lat: r.loc_lat, lng: r.loc_lng },
  zoneId: r.zone_id,
  address: r.address_text,
  isOpen: r.is_open,
  defaultPrepSec: r.default_prep_sec,
  avgPrepSec: r.avg_prep_sec,
});

type RawItem = { id: string; restaurant_id: string; name: string; price_paise: number; is_available: boolean };
const mapItem = (m: RawItem): MenuItemRow => ({
  id: m.id,
  restaurantId: m.restaurant_id,
  name: m.name,
  pricePaise: m.price_paise,
  isAvailable: m.is_available,
});

export const NEARBY_RADIUS_M = 7000;

/** Open restaurants within 7 km, nearest first (GIST index: ST_DWithin filter + KNN `<->` order). */
export async function listNearby(
  db: Queryable,
  at: LatLng,
  limit: number,
  offset: number,
): Promise<(RestaurantRow & { distanceM: number })[]> {
  const rows = await many<RawRestaurant & { distance_m: number }>(
    db,
    `SELECT ${COLS}, ST_Distance(r.location, $1::geography) AS distance_m
       FROM restaurants r
      WHERE r.is_open AND ST_DWithin(r.location, $1::geography, $2)
      ORDER BY r.location <-> $1::geography, r.id
      LIMIT $3 OFFSET $4`,
    [pointEwkt(at), NEARBY_RADIUS_M, limit, offset],
  );
  return rows.map((r) => ({ ...mapRestaurant(r), distanceM: Math.round(r.distance_m) }));
}

export async function findById(db: Queryable, id: string): Promise<RestaurantRow | null> {
  const r = await one<RawRestaurant>(db, `SELECT ${COLS} FROM restaurants r WHERE r.id = $1`, [id]);
  return r && mapRestaurant(r);
}

export async function findByOwner(db: Queryable, ownerUserId: string): Promise<RestaurantRow | null> {
  const r = await one<RawRestaurant>(db, `SELECT ${COLS} FROM restaurants r WHERE r.owner_user_id = $1`, [ownerUserId]);
  return r && mapRestaurant(r);
}

export async function listMenu(db: Queryable, restaurantId: string): Promise<MenuItemRow[]> {
  const rows = await many<RawItem>(
    db,
    `SELECT id, restaurant_id, name, price_paise, is_available FROM menu_items WHERE restaurant_id = $1 ORDER BY name, id`,
    [restaurantId],
  );
  return rows.map(mapItem);
}

export async function findMenuItems(db: Queryable, restaurantId: string, ids: string[]): Promise<MenuItemRow[]> {
  const rows = await many<RawItem>(
    db,
    `SELECT id, restaurant_id, name, price_paise, is_available FROM menu_items WHERE restaurant_id = $1 AND id = ANY($2::uuid[])`,
    [restaurantId, ids],
  );
  return rows.map(mapItem);
}

export async function updateRestaurant(
  db: Queryable,
  id: string,
  patch: { isOpen?: boolean | undefined; defaultPrepSec?: number | undefined },
): Promise<void> {
  await db.query(
    `UPDATE restaurants SET is_open = COALESCE($2, is_open), default_prep_sec = COALESCE($3, default_prep_sec) WHERE id = $1`,
    [id, patch.isOpen ?? null, patch.defaultPrepSec ?? null],
  );
}

/** Updates an item only if it belongs to `restaurantId` (ownership enforced in SQL). Returns the row or null. */
export async function updateMenuItem(
  db: Queryable,
  restaurantId: string,
  itemId: string,
  patch: { isAvailable?: boolean | undefined; pricePaise?: number | undefined },
): Promise<MenuItemRow | null> {
  const r = await one<RawItem>(
    db,
    `UPDATE menu_items SET is_available = COALESCE($3, is_available), price_paise = COALESCE($4, price_paise)
      WHERE id = $2 AND restaurant_id = $1
      RETURNING id, restaurant_id, name, price_paise, is_available`,
    [restaurantId, itemId, patch.isAvailable ?? null, patch.pricePaise ?? null],
  );
  return r && mapItem(r);
}

/** Zone that contains a point (null = outside the service area). */
export async function zoneAt(db: Queryable, p: LatLng): Promise<string | null> {
  const r = await one<{ id: string }>(db, `SELECT id FROM zones WHERE ST_Covers(boundary, $1::geography) LIMIT 1`, [
    pointEwkt(p),
  ]);
  return r?.id ?? null;
}
