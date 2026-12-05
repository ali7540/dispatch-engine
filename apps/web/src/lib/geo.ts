// The one place that converts between our {lat, lng} objects and Leaflet / GeoJSON tuples (frontend.md).
import type { LatLngTuple } from 'leaflet';

export interface LatLng {
  lat: number;
  lng: number;
}

/** Leaflet wants [lat, lng]. */
export const toLeaflet = (p: LatLng): LatLngTuple => [p.lat, p.lng];

/** GeoJSON is [lng, lat] — the opposite order. */
export const fromGeoJson = ([lng, lat]: [number, number]): LatLng => ({ lat, lng });

/** Bengaluru centre, used as the default map view. */
export const CITY_CENTER: LatLng = { lat: 12.9716, lng: 77.5946 };
