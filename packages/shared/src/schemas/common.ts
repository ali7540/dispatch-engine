// Small reusable Zod building blocks used by the other schema files.
import { z } from 'zod';

export const Uuid = z.uuid();
export const IsoDateTime = z.iso.datetime({ offset: true });

/** A point on the map. API uses {lat,lng}; PostGIS uses (lng,lat) — convert only in server/src/lib/geo-sql.ts. */
export const LatLng = z.strictObject({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
});
export type LatLng = z.infer<typeof LatLng>;

/** Integer money in paise (1 INR = 100 paise). Never floats. */
export const Paise = z.number().int().nonnegative();

export const PaginationQuery = z.strictObject({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  cursor: z.string().max(200).optional(),
});
export type PaginationQuery = z.infer<typeof PaginationQuery>;

export const page = <T extends z.ZodType>(item: T) =>
  z.object({ items: z.array(item), nextCursor: z.string().nullable() });

export const IdParam = z.strictObject({ id: Uuid });
