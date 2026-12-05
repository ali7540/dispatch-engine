// All TanStack Query keys in one place (frontend.md), so invalidation is easy to find.
export const qk = {
  me: ['me'] as const,
  restaurants: (params: Record<string, unknown> = {}) => ['restaurants', params] as const,
  restaurant: (id: string) => ['restaurant', id] as const,
  myOrders: ['orders', 'mine'] as const,
  order: (id: string) => ['order', id] as const,
  tracking: (id: string) => ['order', id, 'tracking'] as const,
  myRestaurant: ['restaurant', 'me'] as const,
  restaurantOrders: (status?: string) => ['restaurant', 'orders', status ?? 'all'] as const,
  riderShift: ['rider', 'shift'] as const,
  riderOffer: ['rider', 'offer'] as const,
  riderTasks: ['rider', 'tasks'] as const,
  riderEarnings: (date: string) => ['rider', 'earnings', date] as const,
  opsOrders: (params: Record<string, unknown> = {}) => ['ops', 'orders', params] as const,
};
