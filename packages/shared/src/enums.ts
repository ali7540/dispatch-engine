// Enumerations shared by server, web and simulator.
// Order/offer/rider state meanings: docs/DISPATCH_ENGINE.md §2.

export const ROLES = ['customer', 'restaurant', 'rider', 'ops'] as const;
export type Role = (typeof ROLES)[number];

export const ORDER_STATUSES = [
  'PLACED',
  'ACCEPTED',
  'REJECTED',
  'DISPATCHING',
  'UNASSIGNABLE',
  'ASSIGNED',
  'AT_PICKUP',
  'PICKED_UP',
  'DELIVERED',
  'CANCELLED',
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

/** Statuses after which nothing can change. */
export const TERMINAL_ORDER_STATUSES: readonly OrderStatus[] = ['DELIVERED', 'CANCELLED', 'REJECTED'];

/** Statuses in which a rider is attached to the order. */
export const ACTIVE_RIDER_ORDER_STATUSES: readonly OrderStatus[] = ['ASSIGNED', 'AT_PICKUP', 'PICKED_UP'];

export const OFFER_STATUSES = ['PENDING', 'ACCEPTED', 'DECLINED', 'EXPIRED', 'CANCELLED'] as const;
export type OfferStatus = (typeof OFFER_STATUSES)[number];

export const RIDER_LIVE_STATUSES = ['OFFLINE', 'IDLE', 'RESERVED', 'BUSY'] as const;
export type RiderLiveStatus = (typeof RIDER_LIVE_STATUSES)[number];

export const RIDER_ACCOUNT_STATUSES = ['ACTIVE', 'SUSPENDED'] as const;
export type RiderAccountStatus = (typeof RIDER_ACCOUNT_STATUSES)[number];

export const VEHICLE_TYPES = ['BIKE', 'SCOOTER_EV', 'BICYCLE'] as const;
export type VehicleType = (typeof VEHICLE_TYPES)[number];

export const DISPATCH_STRATEGIES = ['NEAREST', 'SMART'] as const;
export type DispatchStrategy = (typeof DISPATCH_STRATEGIES)[number];

export const REJECT_REASONS = ['OUT_OF_STOCK', 'TOO_BUSY', 'CLOSING', 'OTHER'] as const;
export type RejectReason = (typeof REJECT_REASONS)[number];

export const DECLINE_REASONS = ['TOO_FAR', 'BREAK', 'VEHICLE_ISSUE', 'OTHER'] as const;
export type DeclineReason = (typeof DECLINE_REASONS)[number];

export const LOCATION_REJECT_REASONS = [
  'OUT_OF_BOUNDS',
  'LOW_ACCURACY',
  'FUTURE_TIMESTAMP',
  'TOO_OLD',
  'OUT_OF_ORDER',
  'TELEPORT',
] as const;
export type LocationRejectReason = (typeof LOCATION_REJECT_REASONS)[number];
