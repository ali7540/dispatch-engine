// Turns an OrderRow into the API `Order` shape, hiding fields the viewer must not see (security.md → Privacy).
import type { Order, Role } from '@de/shared';
import type { OrderRow } from './repo.ts';

const iso = (d: Date | null) => (d ? d.toISOString() : null);
const firstName = (name: string | null) => (name ? name.split(' ')[0]! : '');

export function presentOrder(o: OrderRow, viewer: Role): Order {
  // Restaurants never see the exact drop point or address (only the zone).
  const showDrop = viewer !== 'restaurant';
  return {
    id: o.id,
    status: o.status,
    version: o.version,
    restaurant: { id: o.restaurantId, name: o.restaurantName, location: o.pickup },
    customerId: o.customerId,
    items: o.items,
    itemsTotalPaise: o.itemsTotalPaise,
    deliveryFeePaise: o.deliveryFeePaise,
    totalPaise: o.itemsTotalPaise + o.deliveryFeePaise,
    ...(showDrop ? { drop: o.drop, dropAddress: o.dropAddress } : {}),
    dropZoneId: o.dropZoneId,
    note: o.note,
    prepSec: o.prepSec,
    readyAtEstimate: iso(o.readyAtEstimate),
    foodReadyAt: iso(o.foodReadyAt),
    dispatchAt: iso(o.dispatchAt),
    promisedAt: iso(o.promisedAt),
    assignedRider: o.assignedRiderId ? { id: o.assignedRiderId, firstName: firstName(o.assignedRiderName) } : null,
    placedAt: o.placedAt.toISOString(),
    acceptedAt: iso(o.acceptedAt),
    assignedAt: iso(o.assignedAt),
    pickedUpAt: iso(o.pickedUpAt),
    deliveredAt: iso(o.deliveredAt),
    cancelledAt: iso(o.cancelledAt),
    cancelReason: o.cancelReason,
  };
}
