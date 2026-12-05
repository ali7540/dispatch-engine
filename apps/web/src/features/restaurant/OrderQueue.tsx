// Kitchen order queue (T25): lanes New → Preparing → Ready → Done, live from the socket:
// `restaurant:new-order` adds the order at once (chime + badge, AC1), `order:status` refetches.
import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Order, OrderStatusEvent, SOCKET_EVENTS, type RestaurantDetail } from '@de/shared';
import { Badge, Button, EmptyState, ErrorState, LoadingState } from '../../components/index.ts';
import { api } from '../../lib/api-client.ts';
import { playChime } from '../../lib/chime.ts';
import { qk } from '../../lib/query-keys.ts';
import { useSocketEvent } from '../../lib/realtime.ts';
import { OrderCard } from './OrderCard.tsx';
import { groupByLane, upsertOrder, type Lane } from './queue.ts';

type Page = { items: Order[]; nextCursor: string | null };

const LANES: { lane: Lane; title: string }[] = [
  { lane: 'new', title: 'New' },
  { lane: 'preparing', title: 'Preparing' },
  { lane: 'ready', title: 'Ready for pickup' },
  { lane: 'done', title: 'Done' },
];

export function OrderQueue() {
  const qc = useQueryClient();
  const me = useQuery({ queryKey: qk.myRestaurant, queryFn: () => api.get<RestaurantDetail>('/restaurant/me') });
  const ordersKey = qk.restaurantOrders();
  const orders = useQuery({
    queryKey: ordersKey,
    queryFn: () => api.get<Page>('/restaurant/me/orders?limit=100'),
  });
  const [unseen, setUnseen] = useState(0);

  const upsert = (o: Order) =>
    qc.setQueryData<Page>(ordersKey, (old) => (old ? { ...old, items: upsertOrder(old.items, o) } : old));

  useSocketEvent(SOCKET_EVENTS.restaurantNewOrder, Order, (o) => {
    upsert(o);
    setUnseen((n) => n + 1);
    playChime();
  });
  useSocketEvent(SOCKET_EVENTS.orderStatus, OrderStatusEvent, () => {
    void qc.invalidateQueries({ queryKey: ordersKey });
  });

  // Tab title shows unseen new orders, so a kitchen tablet in the background still signals them.
  useEffect(() => {
    document.title = unseen > 0 ? `(${unseen}) New orders · Dispatch` : 'Dispatch Engine';
    return () => {
      document.title = 'Dispatch Engine';
    };
  }, [unseen]);

  const toggleOpen = useMutation({
    mutationFn: (isOpen: boolean) => api.patch<RestaurantDetail>('/restaurant/me', { isOpen }),
    onSuccess: (r) => qc.setQueryData(qk.myRestaurant, r),
  });

  if (me.isPending || orders.isPending) return <LoadingState label="Loading orders" />;
  if (me.isError) return <ErrorState error={me.error} onRetry={() => me.refetch()} />;
  if (orders.isError) return <ErrorState error={orders.error} onRetry={() => orders.refetch()} />;
  const lanes = groupByLane(orders.data.items);

  return (
    <section aria-labelledby="queue-heading" onPointerDown={() => setUnseen(0)}>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <h1 id="queue-heading" className="text-2xl font-semibold">
          Orders
        </h1>
        {unseen > 0 && <Badge tone="danger">{unseen} new</Badge>}
        <span className="text-muted">{me.data.name}</span>
        <div className="ml-auto flex items-center gap-2">
          <Badge tone={me.data.isOpen ? 'success' : 'neutral'}>{me.data.isOpen ? 'Open' : 'Closed'}</Badge>
          <Button variant="secondary" busy={toggleOpen.isPending} onClick={() => toggleOpen.mutate(!me.data.isOpen)}>
            {me.data.isOpen ? 'Close for orders' : 'Open for orders'}
          </Button>
        </div>
      </div>
      {orders.data.items.length === 0 ? (
        <EmptyState title="No orders yet" hint="New orders appear here instantly, with a chime." />
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          {LANES.map(({ lane, title }) => (
            <section key={lane} aria-label={title} className="grid content-start gap-2">
              <h2 className="font-semibold">
                {title} <span className="text-muted">({lanes[lane].length})</span>
              </h2>
              {lanes[lane].map((o) => (
                <OrderCard key={o.id} order={o} defaultPrepSec={me.data.defaultPrepSec} onChanged={upsert} />
              ))}
            </section>
          ))}
        </div>
      )}
    </section>
  );
}
