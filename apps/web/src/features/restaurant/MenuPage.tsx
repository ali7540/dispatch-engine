// Menu availability (T25). Toggling an item is a harmless UI change, so it updates optimistically
// and rolls back if the server refuses (frontend.md: optimistic updates only for harmless UI).
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { MenuItem, RestaurantDetail } from '@de/shared';
import { EmptyState, ErrorState, LoadingState } from '../../components/index.ts';
import { api, ApiError } from '../../lib/api-client.ts';
import { formatPaise } from '../../lib/format.ts';
import { qk } from '../../lib/query-keys.ts';

export function MenuPage() {
  const qc = useQueryClient();
  const me = useQuery({ queryKey: qk.myRestaurant, queryFn: () => api.get<RestaurantDetail>('/restaurant/me') });

  const toggle = useMutation({
    mutationFn: (item: MenuItem) =>
      api.patch<MenuItem>(`/restaurant/me/menu-items/${item.id}`, { isAvailable: !item.isAvailable }),
    onMutate: async (item) => {
      await qc.cancelQueries({ queryKey: qk.myRestaurant });
      const before = qc.getQueryData<RestaurantDetail>(qk.myRestaurant);
      qc.setQueryData<RestaurantDetail>(qk.myRestaurant, (r) =>
        r ? { ...r, menu: r.menu.map((m) => (m.id === item.id ? { ...m, isAvailable: !m.isAvailable } : m)) } : r,
      );
      return { before };
    },
    onError: (_e, _item, ctx) => qc.setQueryData(qk.myRestaurant, ctx?.before),
    onSettled: () => qc.invalidateQueries({ queryKey: qk.myRestaurant }),
  });

  if (me.isPending) return <LoadingState label="Loading menu" />;
  if (me.isError) return <ErrorState error={me.error} onRetry={() => me.refetch()} />;

  return (
    <section aria-labelledby="menu-heading">
      <h1 id="menu-heading" className="mb-4 text-2xl font-semibold">
        Menu
      </h1>
      {toggle.isError && (
        <p role="alert" className="mb-3 text-sm text-red-700">
          {toggle.error instanceof ApiError ? toggle.error.message : 'Could not update the item'}
        </p>
      )}
      {me.data.menu.length === 0 ? (
        <EmptyState title="No menu items" />
      ) : (
        <ul className="grid gap-2">
          {me.data.menu.map((item) => (
            <li
              key={item.id}
              className="flex items-center justify-between rounded-xl border border-line bg-surface px-4 py-3"
            >
              <span>
                <span className="font-medium">{item.name}</span>
                <span className="ml-2 text-sm text-muted">{formatPaise(item.pricePaise)}</span>
              </span>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  className="size-5 accent-brand-600"
                  checked={item.isAvailable}
                  onChange={() => toggle.mutate(item)}
                />
                {item.isAvailable ? 'Available' : 'Unavailable'}
              </label>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
