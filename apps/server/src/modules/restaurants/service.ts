// Restaurant business rules. Owners can only see/change their own restaurant (404 otherwise).
import type { RestaurantDetail, RestaurantSummary, UpdateMenuItemRequest, UpdateRestaurantRequest } from '@de/shared';
import type { AppDeps } from '../../deps.ts';
import { notFound } from '../../lib/errors.ts';
import { decodeCursor, encodeCursor } from '../../lib/http.ts';
import * as repo from './repo.ts';

const toDetail = (r: repo.RestaurantRow, menu: repo.MenuItemRow[]): RestaurantDetail => ({
  id: r.id,
  name: r.name,
  location: r.location,
  zoneId: r.zoneId,
  address: r.address,
  isOpen: r.isOpen,
  defaultPrepSec: r.defaultPrepSec,
  menu: menu.map((m) => ({ id: m.id, name: m.name, pricePaise: m.pricePaise, isAvailable: m.isAvailable })),
});

export function createRestaurantService({ db }: AppDeps) {
  async function ownRestaurant(ownerUserId: string): Promise<repo.RestaurantRow> {
    const r = await repo.findByOwner(db, ownerUserId);
    if (!r) throw notFound('Restaurant');
    return r;
  }

  async function mine(ownerUserId: string): Promise<RestaurantDetail> {
    const r = await ownRestaurant(ownerUserId);
    return toDetail(r, await repo.listMenu(db, r.id));
  }

  return {
    ownRestaurant,
    mine,

    async nearby(q: { lat: number; lng: number; limit: number; cursor?: string | undefined }) {
      const offset = decodeCursor<{ o: number }>(q.cursor)?.o ?? 0;
      const rows = await repo.listNearby(db, { lat: q.lat, lng: q.lng }, q.limit + 1, offset);
      const items: RestaurantSummary[] = rows.slice(0, q.limit).map((r) => ({
        id: r.id,
        name: r.name,
        location: r.location,
        zoneId: r.zoneId,
        isOpen: r.isOpen,
        distanceM: r.distanceM,
        avgPrepSec: r.avgPrepSec,
      }));
      return { items, nextCursor: rows.length > q.limit ? encodeCursor({ o: offset + q.limit }) : null };
    },

    async detail(id: string): Promise<RestaurantDetail> {
      const r = await repo.findById(db, id);
      if (!r) throw notFound('Restaurant');
      return toDetail(r, await repo.listMenu(db, id));
    },

    async updateMine(ownerUserId: string, patch: UpdateRestaurantRequest): Promise<RestaurantDetail> {
      const r = await ownRestaurant(ownerUserId);
      await repo.updateRestaurant(db, r.id, patch);
      return mine(ownerUserId);
    },

    async updateMenuItem(ownerUserId: string, itemId: string, patch: UpdateMenuItemRequest) {
      const r = await ownRestaurant(ownerUserId);
      const item = await repo.updateMenuItem(db, r.id, itemId, patch);
      if (!item) throw notFound('Menu item'); // also when it belongs to another restaurant
      return { id: item.id, name: item.name, pricePaise: item.pricePaise, isAvailable: item.isAvailable };
    },
  };
}
