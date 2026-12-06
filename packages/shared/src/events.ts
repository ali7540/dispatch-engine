// Domain event types (written to the order_events outbox, then published to Redis Streams)
// and Socket.IO event names. Socket payload schemas are added in T18.

export const DOMAIN_EVENT_TYPES = [
  'order.placed',
  'order.accepted',
  'order.rejected',
  'order.prep_time_changed',
  'order.food_ready',
  'order.cancelled',
  'order.dispatching',
  'order.assigned',
  'order.unassignable',
  'order.at_pickup',
  'order.picked_up',
  'order.delivered',
  'offer.sent',
  'offer.accepted',
  'offer.declined',
  'offer.expired',
  'offer.cancelled',
  'rider.shift_started',
  'rider.shift_ended',
  'rider.went_offline',
  'rider.suspended',
] as const;
export type DomainEventType = (typeof DOMAIN_EVENT_TYPES)[number];

export type AggregateType = 'order' | 'offer' | 'rider';

/** Which Redis Stream an aggregate's events go to. */
export const STREAM_FOR_AGGREGATE: Record<AggregateType, string> = {
  order: 'de:stream:orders',
  offer: 'de:stream:offers',
  rider: 'de:stream:riders',
};

export const SOCKET_EVENTS = {
  orderSubscribe: 'order:subscribe',
  orderUnsubscribe: 'order:unsubscribe',
  opsViewport: 'ops:viewport',
  orderStatus: 'order:status',
  orderRiderLocation: 'order:rider-location',
  restaurantNewOrder: 'restaurant:new-order',
  riderOffer: 'rider:offer',
  riderOfferCancelled: 'rider:offer-cancelled',
  riderTaskUpdated: 'rider:task-updated',
  opsRidersSnapshot: 'ops:riders-snapshot',
  opsOrderUpdated: 'ops:order-updated',
  opsAlert: 'ops:alert',
} as const;
