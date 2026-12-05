// Order contracts — docs/API.md §5.
import { z } from 'zod';
import { ORDER_STATUSES, REJECT_REASONS } from '../enums.ts';
import { IsoDateTime, LatLng, Paise, Uuid } from './common.ts';

export const CreateOrderRequest = z.strictObject({
  restaurantId: Uuid,
  items: z
    .array(z.strictObject({ menuItemId: Uuid, quantity: z.number().int().min(1).max(20) }))
    .min(1)
    .max(30),
  drop: LatLng,
  dropAddress: z.string().trim().min(1).max(200),
  note: z.string().trim().max(200).optional(),
});
export type CreateOrderRequest = z.infer<typeof CreateOrderRequest>;

export const OrderItem = z.object({
  menuItemId: Uuid,
  name: z.string(),
  unitPricePaise: Paise,
  quantity: z.number().int(),
});

const NullableTime = IsoDateTime.nullable();

/** Full order. Some fields are removed depending on who is asking (see orders/presenter.ts). */
export const Order = z.object({
  id: Uuid,
  status: z.enum(ORDER_STATUSES),
  version: z.number().int(),
  restaurant: z.object({ id: Uuid, name: z.string(), location: LatLng }),
  customerId: Uuid,
  items: z.array(OrderItem),
  itemsTotalPaise: Paise,
  deliveryFeePaise: Paise,
  totalPaise: Paise,
  drop: LatLng.optional(),
  dropAddress: z.string().optional(),
  dropZoneId: Uuid,
  note: z.string().nullable(),
  prepSec: z.number().int().nullable(),
  readyAtEstimate: NullableTime,
  foodReadyAt: NullableTime,
  dispatchAt: NullableTime,
  promisedAt: NullableTime,
  assignedRider: z.object({ id: Uuid, firstName: z.string() }).nullable(),
  placedAt: IsoDateTime,
  acceptedAt: NullableTime,
  assignedAt: NullableTime,
  pickedUpAt: NullableTime,
  deliveredAt: NullableTime,
  cancelledAt: NullableTime,
  cancelReason: z.string().nullable(),
});
export type Order = z.infer<typeof Order>;

export const AcceptOrderRequest = z.strictObject({ prepSec: z.number().int().min(300).max(3600) });
export const RejectOrderRequest = z.strictObject({
  reason: z.enum(REJECT_REASONS),
  note: z.string().trim().max(200).optional(),
});
export const PrepTimeRequest = z.strictObject({ prepSec: z.number().int().min(300).max(3600) });
export const CancelOrderRequest = z.strictObject({ reason: z.string().trim().min(1).max(200) });

export const ListOrdersQuery = z.strictObject({
  status: z.enum(ORDER_STATUSES).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  cursor: z.string().max(200).optional(),
});
export type ListOrdersQuery = z.infer<typeof ListOrdersQuery>;

// ---------- Phase 3: customer tracking (T24) ----------
/** GET /orders/:id/tracking. `rider` only while ASSIGNED..PICKED_UP (security.md → Privacy). */
export const OrderTracking = z.object({
  orderId: Uuid,
  status: z.enum(ORDER_STATUSES),
  version: z.number().int(),
  restaurant: z.object({ name: z.string(), location: LatLng }),
  drop: LatLng,
  foodReadyAt: NullableTime,
  promisedAt: NullableTime,
  rider: z.object({ firstName: z.string(), location: LatLng.nullable(), lastPingAt: NullableTime }).nullable(),
  etaToDoorSec: z.number().int().nullable(),
  timeline: z.array(z.object({ status: z.enum(ORDER_STATUSES), at: IsoDateTime })),
});
export type OrderTracking = z.infer<typeof OrderTracking>;

/** Payload of the `order:status` socket event (API §10). */
export const OrderStatusEvent = z.object({
  orderId: Uuid,
  status: z.enum(ORDER_STATUSES),
  at: z.string().optional(),
  version: z.number().int(),
});
export type OrderStatusEvent = z.infer<typeof OrderStatusEvent>;

/** Payload of the `order:rider-location` socket event (API §10). */
export const OrderRiderLocationEvent = z.object({
  orderId: Uuid,
  lat: z.number(),
  lng: z.number(),
  etaToNextStopSec: z.number(),
  distanceToNextStopM: z.number().optional(),
  at: z.string(),
});
export type OrderRiderLocationEvent = z.infer<typeof OrderRiderLocationEvent>;
