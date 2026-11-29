// Restaurant & menu contracts — docs/API.md §4.
import { z } from 'zod';
import { LatLng, Paise, Uuid } from './common.ts';

export const NearbyRestaurantsQuery = z.strictObject({
  lat: z.coerce.number().min(-90).max(90),
  lng: z.coerce.number().min(-180).max(180),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  cursor: z.string().max(200).optional(),
});
export type NearbyRestaurantsQuery = z.infer<typeof NearbyRestaurantsQuery>;

export const RestaurantSummary = z.object({
  id: Uuid,
  name: z.string(),
  location: LatLng,
  zoneId: Uuid,
  isOpen: z.boolean(),
  distanceM: z.number(),
  avgPrepSec: z.number().int().nullable(),
});
export type RestaurantSummary = z.infer<typeof RestaurantSummary>;

export const MenuItem = z.object({
  id: Uuid,
  name: z.string(),
  pricePaise: Paise,
  isAvailable: z.boolean(),
});
export type MenuItem = z.infer<typeof MenuItem>;

export const RestaurantDetail = z.object({
  id: Uuid,
  name: z.string(),
  location: LatLng,
  zoneId: Uuid,
  address: z.string(),
  isOpen: z.boolean(),
  defaultPrepSec: z.number().int(),
  menu: z.array(MenuItem),
});
export type RestaurantDetail = z.infer<typeof RestaurantDetail>;

export const UpdateRestaurantRequest = z.strictObject({
  isOpen: z.boolean().optional(),
  defaultPrepSec: z.number().int().min(300).max(3600).optional(),
});
export type UpdateRestaurantRequest = z.infer<typeof UpdateRestaurantRequest>;

export const UpdateMenuItemRequest = z.strictObject({
  isAvailable: z.boolean().optional(),
  pricePaise: z.number().int().min(100).max(500_000).optional(),
});
export type UpdateMenuItemRequest = z.infer<typeof UpdateMenuItemRequest>;
