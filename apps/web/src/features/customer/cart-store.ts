// Customer cart + delivery location, kept in memory for this tab (one restaurant per cart, like real apps).
// The Idempotency-Key for checkout belongs to the cart: it stays the same while the cart is unchanged, so
// a double click or a retry after a network error can never create two orders (T24 AC1, API §1.4).
import { useSyncExternalStore } from 'react';
import type { LatLng, MenuItem } from '@de/shared';
import { newIdempotencyKey } from '../../lib/api-client.ts';

export interface CartLine {
  item: MenuItem;
  quantity: number;
}

export interface DropLocation {
  point: LatLng;
  address: string;
}

interface CartState {
  restaurantId: string | null;
  restaurantName: string;
  lines: CartLine[];
  checkoutKey: string;
  drop: DropLocation | null;
}

const MAX_QTY = 20; // API: quantity 1..20

let state: CartState = {
  restaurantId: null,
  restaurantName: '',
  lines: [],
  checkoutKey: newIdempotencyKey(),
  drop: null,
};
const listeners = new Set<() => void>();

function set(next: Partial<CartState>, cartChanged = true) {
  state = { ...state, ...next, ...(cartChanged ? { checkoutKey: newIdempotencyKey() } : {}) };
  for (const l of listeners) l();
}

export const cartStore = {
  get: () => state,
  subscribe(l: () => void) {
    listeners.add(l);
    return () => listeners.delete(l);
  },
  /** Adds one of `item`. Switching restaurant starts a new cart. */
  add(restaurant: { id: string; name: string }, item: MenuItem) {
    const lines = state.restaurantId === restaurant.id ? state.lines : [];
    const found = lines.find((l) => l.item.id === item.id);
    const next = found
      ? lines.map((l) => (l.item.id === item.id ? { ...l, quantity: Math.min(MAX_QTY, l.quantity + 1) } : l))
      : [...lines, { item, quantity: 1 }];
    set({ restaurantId: restaurant.id, restaurantName: restaurant.name, lines: next });
  },
  remove(itemId: string) {
    const lines = state.lines
      .map((l) => (l.item.id === itemId ? { ...l, quantity: l.quantity - 1 } : l))
      .filter((l) => l.quantity > 0);
    set({ lines, ...(lines.length === 0 ? { restaurantId: null, restaurantName: '' } : {}) });
  },
  clear() {
    set({ restaurantId: null, restaurantName: '', lines: [] });
  },
  setDrop(drop: DropLocation) {
    set({ drop });
  },
  /** For tests. */
  reset() {
    state = { restaurantId: null, restaurantName: '', lines: [], checkoutKey: newIdempotencyKey(), drop: null };
    for (const l of listeners) l();
  },
};

export const cartTotalPaise = (lines: CartLine[]) => lines.reduce((s, l) => s + l.item.pricePaise * l.quantity, 0);

export function useCart(): CartState {
  return useSyncExternalStore(cartStore.subscribe, cartStore.get, cartStore.get);
}
