// Customer home: where to deliver + open restaurants nearby (API §4, sorted by distance).
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import type { RestaurantSummary } from '@de/shared';
import { EmptyState, ErrorState, LoadingState } from '../../components/index.ts';
import { api } from '../../lib/api-client.ts';
import { formatDistance, formatDuration } from '../../lib/format.ts';
import { CITY_CENTER } from '../../lib/geo.ts';
import { qk } from '../../lib/query-keys.ts';
import { useCart } from './cart-store.ts';
import { DropPicker } from './DropPicker.tsx';

export function CustomerHome() {
  const { drop } = useCart();
  const at = drop?.point ?? CITY_CENTER;
  // Round the query key so tiny pin moves don't refetch (≈ 100 m).
  const params = { lat: +at.lat.toFixed(3), lng: +at.lng.toFixed(3) };
  const list = useQuery({
    queryKey: qk.restaurants(params),
    queryFn: () => api.get<{ items: RestaurantSummary[] }>(`/restaurants?lat=${at.lat}&lng=${at.lng}&limit=50`),
  });

  return (
    <div className="grid gap-6 lg:grid-cols-[22rem_1fr]">
      <DropPicker />
      <section aria-labelledby="restaurants-heading">
        <h1 id="restaurants-heading" className="mb-4 text-2xl font-semibold">
          Restaurants near you
        </h1>
        {list.isPending ? (
          <LoadingState label="Finding restaurants" />
        ) : list.isError ? (
          <ErrorState error={list.error} onRetry={() => list.refetch()} />
        ) : list.data.items.length === 0 ? (
          <EmptyState title="No open restaurants within 7 km" hint="Move the pin closer to the city centre." />
        ) : (
          <ul className="grid gap-3 sm:grid-cols-2">
            {list.data.items.map((r) => (
              <li key={r.id}>
                <Link
                  to={`/customer/restaurants/${r.id}`}
                  className="block rounded-xl border border-line bg-surface p-4 hover:border-brand-500"
                >
                  <p className="font-semibold">{r.name}</p>
                  <p className="text-sm text-muted">
                    {formatDistance(r.distanceM)}
                    {r.avgPrepSec ? ` · ready in ~${formatDuration(r.avgPrepSec)}` : ''}
                  </p>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
