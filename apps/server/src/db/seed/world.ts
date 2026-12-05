// Deterministic demo city generator (pure: same seed → same data). Used by `make seed` and later
// by the simulator. City: Bengaluru bounding box, 4×3 zone grid (docs/SIMULATOR.md §1).
import { SeededRng } from '../../lib/clock.ts';
import type { LatLng } from '../../domain/geo.ts';

export interface SeedZone {
  id: string;
  name: string;
  ring: LatLng[];
  center: LatLng;
  weight: number;
}
export interface SeedRestaurant {
  id: string;
  ownerId: string;
  name: string;
  zoneId: string;
  location: LatLng;
  address: string;
  prepSec: number;
}
export interface SeedMenuItem {
  id: string;
  restaurantId: string;
  name: string;
  pricePaise: number;
}
export interface SeedUser {
  id: string;
  email: string;
  role: 'customer' | 'restaurant' | 'rider' | 'ops';
  name: string;
}
export interface SeedRider {
  id: string;
  vehicle: 'BIKE' | 'SCOOTER_EV' | 'BICYCLE';
  homeZoneId: string;
  maxBatch: number;
  isSimulated: boolean;
}

export interface SeedWorld {
  zones: SeedZone[];
  users: SeedUser[];
  restaurants: SeedRestaurant[];
  menuItems: SeedMenuItem[];
  riders: SeedRider[];
}

export const BLR_BBOX = { minLng: 77.45, minLat: 12.85, maxLng: 77.75, maxLat: 13.1 };
const ZONE_NAMES = [
  'Yelahanka',
  'Hebbal',
  'KR Puram',
  'Whitefield',
  'Malleshwaram',
  'MG Road',
  'Indiranagar',
  'Marathahalli',
  'Vijayanagar',
  'Jayanagar',
  'Koramangala',
  'HSR Layout',
];
const CUISINES: Record<string, string[]> = {
  Biryani: ['Chicken Biryani', 'Mutton Biryani', 'Veg Biryani', 'Raita', 'Chicken 65', 'Gulab Jamun'],
  'South Indian': ['Masala Dosa', 'Idli Vada', 'Rava Dosa', 'Filter Coffee', 'Pongal', 'Kesari Bath'],
  'North Indian': ['Paneer Butter Masala', 'Dal Makhani', 'Butter Naan', 'Jeera Rice', 'Chole Bhature', 'Lassi'],
  Chinese: ['Veg Hakka Noodles', 'Chilli Chicken', 'Fried Rice', 'Manchurian', 'Spring Rolls', 'Hot & Sour Soup'],
  Pizza: ['Margherita', 'Farmhouse', 'Pepperoni', 'Garlic Bread', 'Pasta Arrabbiata', 'Brownie'],
  Burgers: ['Classic Burger', 'Chicken Burger', 'Fries', 'Peri Peri Fries', 'Shake', 'Wrap'],
};
const BRAND_WORDS = [
  'Meghana',
  'Udupi',
  'Empire',
  'Royal',
  'Namma',
  'Delhi',
  'Golden',
  'Urban',
  'Spice',
  'Corner',
  'Hatti',
  'Paradise',
];

/**
 * Deterministic UUID v7-shaped ids: a fixed time prefix + a counter, so ids are stable across runs
 * and readable in logs (e.g. ...-000000000201). Not used for real traffic — real ids come from uuidv7().
 */
export function seedId(kind: number, n: number): string {
  const tail = (kind * 1_000_000 + n).toString(16).padStart(12, '0');
  return `0193b000-0000-7000-8000-${tail}`;
}

export function buildWorld(
  opts: { seed?: number; restaurants?: number; riders?: number; customers?: number } = {},
): SeedWorld {
  const rng = new SeededRng(opts.seed ?? 1);
  const nRestaurants = opts.restaurants ?? 300;
  const nRiders = opts.riders ?? 2000;
  const nCustomers = opts.customers ?? 50;
  const { minLng, minLat, maxLng, maxLat } = BLR_BBOX;
  const cols = 4;
  const rows = 3;
  const dLng = (maxLng - minLng) / cols;
  const dLat = (maxLat - minLat) / rows;

  const zones: SeedZone[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const i = r * cols + c;
      const south = maxLat - (r + 1) * dLat;
      const west = minLng + c * dLng;
      const ring = [
        { lat: south, lng: west },
        { lat: south, lng: west + dLng },
        { lat: south + dLat, lng: west + dLng },
        { lat: south + dLat, lng: west },
      ];
      const central = (c === 1 || c === 2) && r >= 1; // denser demand in the middle/south
      zones.push({
        id: seedId(1, i + 1),
        name: `Z${String(i + 1).padStart(2, '0')} ${ZONE_NAMES[i]}`,
        ring,
        center: { lat: south + dLat / 2, lng: west + dLng / 2 },
        weight: central ? 3 : 1,
      });
    }
  }
  const weighted = zones.flatMap((z) => Array<SeedZone>(z.weight).fill(z));
  const pointIn = (z: SeedZone): LatLng => ({
    lat: z.ring[0]!.lat + rng.next() * dLat * 0.96 + dLat * 0.02,
    lng: z.ring[0]!.lng + rng.next() * dLng * 0.96 + dLng * 0.02,
  });

  const users: SeedUser[] = [];
  const restaurants: SeedRestaurant[] = [];
  const menuItems: SeedMenuItem[] = [];
  const riders: SeedRider[] = [];

  users.push({ id: seedId(2, 1), email: 'ops1@demo.local', role: 'ops', name: 'Ops One' });
  users.push({ id: seedId(2, 2), email: 'ops2@demo.local', role: 'ops', name: 'Ops Two' });
  for (let i = 1; i <= nCustomers; i++) {
    users.push({ id: seedId(3, i), email: `customer${i}@demo.local`, role: 'customer', name: `Customer ${i}` });
  }

  const cuisines = Object.keys(CUISINES);
  for (let i = 1; i <= nRestaurants; i++) {
    const zone = rng.pick(weighted);
    const cuisine = rng.pick(cuisines);
    const ownerId = seedId(4, i);
    const id = seedId(5, i);
    users.push({ id: ownerId, email: `restaurant${i}@demo.local`, role: 'restaurant', name: `Owner ${i}` });
    restaurants.push({
      id,
      ownerId,
      name: `${rng.pick(BRAND_WORDS)} ${cuisine} ${i}`,
      zoneId: zone.id,
      location: pointIn(zone),
      address: `${rng.int(1, 200)} ${zone.name.slice(4)} Main Road`,
      prepSec: rng.int(8, 25) * 60,
    });
    CUISINES[cuisine]!.forEach((dish, j) => {
      menuItems.push({
        id: seedId(6, i * 20 + j),
        restaurantId: id,
        name: dish,
        pricePaise: rng.int(8, 45) * 1000 - 100,
      });
    });
  }

  const vehicles = ['BIKE', 'BIKE', 'BIKE', 'SCOOTER_EV', 'BICYCLE'] as const;
  for (let i = 1; i <= nRiders; i++) {
    const zone = rng.pick(weighted);
    const id = seedId(7, i);
    users.push({ id, email: `rider${i}@demo.local`, role: 'rider', name: `Rider ${i}` });
    riders.push({ id, vehicle: rng.pick(vehicles), homeZoneId: zone.id, maxBatch: 2, isSimulated: i > 1 });
  }

  return { zones, users, restaurants, menuItems, riders };
}
