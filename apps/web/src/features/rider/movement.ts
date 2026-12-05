// Pure geo helpers for the rider app: distance, and moving a simulated rider toward a target.
import type { LatLng } from '../../lib/geo.ts';

const EARTH_M = 6_371_000;
const rad = (d: number) => (d * Math.PI) / 180;

export function distanceM(a: LatLng, b: LatLng): number {
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_M * Math.asin(Math.sqrt(h));
}

/** Moves `meters` from `from` straight toward `to`, stopping exactly on `to`. */
export function stepToward(from: LatLng, to: LatLng, meters: number): LatLng {
  const d = distanceM(from, to);
  if (d <= meters || d === 0) return { ...to };
  const f = meters / d;
  return { lat: from.lat + (to.lat - from.lat) * f, lng: from.lng + (to.lng - from.lng) * f };
}

/** A point `meters` south of `p` (where a simulated rider starts when it has no position yet). */
export const southOf = (p: LatLng, meters: number): LatLng => ({ lat: p.lat - meters / 111_320, lng: p.lng });

/** Google Maps directions link for real navigation (opens the app on phones). */
export const directionsUrl = (to: LatLng): string =>
  `https://www.google.com/maps/dir/?api=1&destination=${to.lat.toFixed(6)},${to.lng.toFixed(6)}&travelmode=two-wheeler`;
