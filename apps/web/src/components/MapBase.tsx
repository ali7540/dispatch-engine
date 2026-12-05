// Base Leaflet map (react-leaflet v5, canvas renderer, OSM attribution — frontend.md map rules).
// Features add markers/layers as children.
import type { ReactNode } from 'react';
import { MapContainer, TileLayer } from 'react-leaflet';
import { CITY_CENTER, toLeaflet, type LatLng } from '../lib/geo.ts';

const TILE_URL = import.meta.env['VITE_TILE_URL'] ?? 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const ATTRIBUTION = import.meta.env['VITE_TILE_ATTRIBUTION'] ?? '&copy; OpenStreetMap contributors';

export function MapBase({
  center = CITY_CENTER,
  zoom = 12,
  className = 'h-96 w-full rounded-xl',
  children,
}: {
  center?: LatLng;
  zoom?: number;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <MapContainer center={toLeaflet(center)} zoom={zoom} preferCanvas className={className} scrollWheelZoom>
      <TileLayer url={TILE_URL} attribution={ATTRIBUTION} />
      {children}
    </MapContainer>
  );
}
