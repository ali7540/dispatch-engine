// Pure geometry helpers. Coordinates are {lat, lng} in degrees; distances in metres.
// (PostGIS/GeoJSON use [lng, lat] — conversion happens only in lib/geo-sql.ts.)

export interface LatLng {
  lat: number;
  lng: number;
}

export interface BBox {
  minLng: number;
  minLat: number;
  maxLng: number;
  maxLat: number;
}

const EARTH_RADIUS_M = 6_371_000;
const toRad = (deg: number) => (deg * Math.PI) / 180;

/** Great-circle distance in metres (haversine formula). */
export function haversineM(a: LatLng, b: LatLng): number {
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function inBBox(p: LatLng, box: BBox): boolean {
  return p.lat >= box.minLat && p.lat <= box.maxLat && p.lng >= box.minLng && p.lng <= box.maxLng;
}

/** Roads are not straight: multiply straight-line distance by this (DISPATCH_ENGINE §6.1, ADR-0007). */
export const DETOUR_FACTOR = 1.35;
/** Default rider speed when no zone/hour data exists: 5.5 m/s ≈ 20 km/h. */
export const DEFAULT_SPEED_MPS = 5.5;

/** Heuristic travel time in seconds over roads. */
export function heuristicTravelSec(from: LatLng, to: LatLng, speedMps = DEFAULT_SPEED_MPS): number {
  return Math.round((haversineM(from, to) * DETOUR_FACTOR) / speedMps);
}

/** True if `p` is within `radiusM` metres of `center` (geofence check). */
export function withinRadius(p: LatLng, center: LatLng, radiusM: number): boolean {
  return haversineM(p, center) <= radiusM;
}
