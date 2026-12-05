// Pure geometry fixtures shared by unit and integration tests (no DB imports here).
import type { LatLng } from '../../src/domain/geo.ts';

export const MG_ROAD: LatLng = { lat: 12.9756, lng: 77.6066 };

/** A point `metres` due north of `p` (exact on a sphere: distance = R × Δlat in radians). */
export const north = (p: LatLng, metres: number): LatLng => ({
  lat: p.lat + (metres / 6_371_000) * (180 / Math.PI),
  lng: p.lng,
});
