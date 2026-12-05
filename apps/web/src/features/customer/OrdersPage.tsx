// Order history (newest first, cursor pagination; API §1.5).
import { useInfiniteQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import type { Order } from '@de/shared';
import { Badge, Button, EmptyState, ErrorState, LoadingState } from '../../components/index.ts';
import { api } from '../../lib/api-client.ts';
import { formatPaise, formatTime } from '../../lib/format.ts';
import { qk } from '../../lib/query-keys.ts';

type Page = { items: Order[]; nextCursor: string | null };

export function OrdersPage() {
  const q = useInfiniteQuery({
    queryKey: qk.myOrders,
    initialPageParam: '',
    queryFn: ({ pageParam }) =>
      api.get<Page>(`/orders?limit=20${pageParam ? `&cursor=${encodeURIComponent(pageParam)}` : ''}`),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });

  if (q.isPending) return <LoadingState label="Loading your orders" />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const orders = q.data.pages.flatMap((p) => p.items);

  return (
    <section aria-labelledby="orders-heading">
      <h1 id="orders-heading" className="mb-4 text-2xl font-semibold">
        My orders
      </h1>
      {orders.length === 0 ? (
        <EmptyState
          title="No orders yet"
          action={
            <Link to="/customer" className="text-brand-700 underline">
              Find a restaurant
            </Link>
          }
        />
      ) : (
        <ul className="grid gap-2">
          {orders.map((o) => (
            <li key={o.id}>
              <Link
                to={`/customer/orders/${o.id}`}
                className="flex items-center justify-between gap-3 rounded-xl border border-line bg-surface px-4 py-3 hover:border-brand-500"
              >
                <span>
                  <span className="font-medium">{o.restaurant.name}</span>
                  <span className="ml-2 text-sm text-muted">
                    {formatTime(o.placedAt)} · {formatPaise(o.totalPaise)}
                  </span>
                </span>
                <Badge status={o.status} />
              </Link>
            </li>
          ))}
        </ul>
      )}
      {q.hasNextPage && (
        <div className="mt-4 flex justify-center">
          <Button variant="secondary" busy={q.isFetchingNextPage} onClick={() => q.fetchNextPage()}>
            Load more
          </Button>
        </div>
      )}
    </section>
  );
}
