// Ops orders table (T27): filters (status, zone, late), cursor pagination, live refresh from `ops:order-updated`.
import { useMemo, useRef, useState } from 'react';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router';
import { ORDER_STATUSES, OpsOrderUpdatedEvent, SOCKET_EVENTS, type OpsOrderListItem, type Zone } from '@de/shared';
import { Badge, Button, EmptyState, ErrorState, LoadingState, Table } from '../../components/index.ts';
import { api } from '../../lib/api-client.ts';
import { formatPaise, formatTime, humanize } from '../../lib/format.ts';
import { qk } from '../../lib/query-keys.ts';
import { useSocketEvent } from '../../lib/realtime.ts';

type Page = { items: OpsOrderListItem[]; nextCursor: string | null };
const REFRESH_MIN_MS = 2000; // at most one refetch per 2 s however many orders change

export function OpsOrdersPage() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [status, setStatus] = useState('');
  const [zoneId, setZoneId] = useState('');
  const [late, setLate] = useState(false);
  const filters = useMemo(() => ({ status, zoneId, late }), [status, zoneId, late]);

  const zones = useQuery({ queryKey: qk.zones, queryFn: () => api.get<Zone[]>('/ops/zones'), staleTime: 600_000 });
  const zoneName = useMemo(() => new Map((zones.data ?? []).map((z) => [z.id, z.name])), [zones.data]);
  const q = useInfiniteQuery({
    queryKey: qk.opsOrders(filters),
    initialPageParam: '',
    queryFn: ({ pageParam }) => {
      const p = new URLSearchParams({ limit: '25' });
      if (status) p.set('status', status);
      if (zoneId) p.set('zoneId', zoneId);
      if (late) p.set('late', 'true');
      if (pageParam) p.set('cursor', pageParam);
      return api.get<Page>(`/ops/orders?${p}`);
    },
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });

  const lastRefresh = useRef(0);
  useSocketEvent(SOCKET_EVENTS.opsOrderUpdated, OpsOrderUpdatedEvent, () => {
    if (Date.now() - lastRefresh.current < REFRESH_MIN_MS) return;
    lastRefresh.current = Date.now();
    void qc.invalidateQueries({ queryKey: ['ops', 'orders'] });
  });

  const rows = q.data?.pages.flatMap((p) => p.items) ?? [];
  const select = 'rounded-lg border border-line bg-surface px-2 py-1.5 text-sm';

  return (
    <section aria-labelledby="ops-orders-heading" className="grid gap-4">
      <h1 id="ops-orders-heading" className="text-2xl font-semibold">
        Orders
      </h1>
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2 text-sm">
          Status
          <select className={select} value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">All</option>
            {ORDER_STATUSES.map((s) => (
              <option key={s} value={s}>
                {humanize(s)}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2 text-sm">
          Zone
          <select className={select} value={zoneId} onChange={(e) => setZoneId(e.target.value)}>
            <option value="">All</option>
            {(zones.data ?? []).map((z) => (
              <option key={z.id} value={z.id}>
                {z.name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={late} onChange={(e) => setLate(e.target.checked)} className="size-4" />
          Late only
        </label>
      </div>
      {q.isPending ? (
        <LoadingState label="Loading orders" />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : rows.length === 0 ? (
        <EmptyState title="No orders match these filters" />
      ) : (
        <Table
          caption="Orders, newest first"
          rows={rows}
          rowKey={(r) => r.id}
          onRowClick={(r) => navigate(`/ops/orders/${r.id}`)}
          columns={[
            {
              key: 'id',
              header: 'Order',
              render: (r) => <span className="font-mono">#{r.id.slice(-6).toUpperCase()}</span>,
            },
            {
              key: 'status',
              header: 'Status',
              render: (r) => (
                <span className="flex gap-1">
                  <Badge status={r.status} />
                  {r.late && <Badge tone="danger">Late</Badge>}
                </span>
              ),
            },
            { key: 'restaurant', header: 'Restaurant', render: (r) => r.restaurantName },
            { key: 'zone', header: 'Zone', render: (r) => zoneName.get(r.pickupZoneId) ?? '—' },
            { key: 'rider', header: 'Rider', render: (r) => r.assignedRider?.firstName ?? '—' },
            { key: 'placed', header: 'Placed', render: (r) => formatTime(r.placedAt) },
            { key: 'total', header: 'Total', render: (r) => formatPaise(r.totalPaise), className: 'text-right' },
          ]}
        />
      )}
      {q.hasNextPage && (
        <div className="flex justify-center">
          <Button variant="secondary" busy={q.isFetchingNextPage} onClick={() => q.fetchNextPage()}>
            Load more
          </Button>
        </div>
      )}
    </section>
  );
}
