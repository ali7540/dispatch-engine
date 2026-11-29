// The only place that converts between API {lat,lng} and PostGIS (lng lat) order.
// Values are passed as EWKT text parameters, so SQL stays parameterised.
import type { LatLng } from '../domain/geo.ts';

/** EWKT for a point: 'SRID=4326;POINT(lng lat)'. Use as a query parameter for a geography column. */
export const pointEwkt = (p: LatLng): string => `SRID=4326;POINT(${p.lng} ${p.lat})`;

/** EWKT for a closed polygon ring given as {lat,lng}[] (first point is repeated at the end). */
export function polygonEwkt(ring: LatLng[]): string {
  const pts = [...ring, ring[0]!].map((p) => `${p.lng} ${p.lat}`).join(', ');
  return `SRID=4326;POLYGON((${pts}))`;
}

/** SQL snippet selecting lat/lng from a geography column, e.g. latLngSql('r.location', 'loc') → loc_lat, loc_lng. */
export const latLngSql = (column: string, alias: string): string =>
  `ST_Y(${column}::geometry) AS ${alias}_lat, ST_X(${column}::geometry) AS ${alias}_lng`;
