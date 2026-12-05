// One restaurant: menu on the left, cart + checkout on the right.
import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from 'react-router';
import type { RestaurantDetail } from '@de/shared';
import { Badge, Button, EmptyState, ErrorState, LoadingState } from '../../components/index.ts';
import { api } from '../../lib/api-client.ts';
import { formatPaise } from '../../lib/format.ts';
import { qk } from '../../lib/query-keys.ts';
import { cartStore, useCart } from './cart-store.ts';
import { Checkout } from './Checkout.tsx';

export function RestaurantPage() {
  const { id = '' } = useParams();
  const cart = useCart();
  const q = useQuery({ queryKey: qk.restaurant(id), queryFn: () => api.get<RestaurantDetail>(`/restaurants/${id}`) });

  if (q.isPending) return <LoadingState label="Loading menu" />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const r = q.data;
  const otherCart = cart.restaurantId && cart.restaurantId !== r.id;

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_22rem]">
      <section aria-labelledby="menu-heading">
        <Link to="/customer" className="text-sm text-muted hover:underline">
          ← All restaurants
        </Link>
        <h1 id="menu-heading" className="mt-2 text-2xl font-semibold">
          {r.name}
        </h1>
        <p className="mb-4 text-sm text-muted">
          {r.address} {!r.isOpen && <Badge tone="danger">Closed</Badge>}
        </p>
        {r.menu.length === 0 ? (
          <EmptyState title="No menu items yet" />
        ) : (
          <ul className="grid gap-2">
            {r.menu.map((item) => (
              <li
                key={item.id}
                className="flex items-center justify-between rounded-xl border border-line bg-surface px-4 py-3"
              >
                <span>
                  <span className="font-medium">{item.name}</span>
                  <span className="ml-2 text-sm text-muted">{formatPaise(item.pricePaise)}</span>
                  {!item.isAvailable && (
                    <span className="ml-2">
                      <Badge tone="neutral">Unavailable</Badge>
                    </span>
                  )}
                </span>
                <Button
                  variant="secondary"
                  disabled={!item.isAvailable || !r.isOpen}
                  onClick={() => cartStore.add({ id: r.id, name: r.name }, item)}
                  aria-label={`Add ${item.name}`}
                >
                  Add
                </Button>
              </li>
            ))}
          </ul>
        )}
      </section>
      <aside aria-labelledby="cart-heading" className="h-fit rounded-xl border border-line bg-surface p-4">
        <h2 id="cart-heading" className="mb-3 font-semibold">
          Your cart
        </h2>
        {otherCart && (
          <p className="mb-2 text-sm text-muted">
            Your cart has items from {cart.restaurantName}. Adding here starts a new cart.
          </p>
        )}
        <Checkout />
      </aside>
    </div>
  );
}
