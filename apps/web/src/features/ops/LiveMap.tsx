// Ops live map (T27): zone outlines, live riders (canvas layer), active orders at their restaurants,
// and a drawer with rider details. Clicking an order opens its detail page.
import { useCallback, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router';
import { CircleMarker, Polygon, Tooltip } from 'react-leaflet';
import { TERMINAL_ORDER_STATUSES, type OpsOrderListItem, type OpsRiderDetail, type Zone } from '@de/shared';
import { Badge, Drawer, ErrorState, LoadingState, MapBase } from '../../components/index.ts';
import { api } from '../../lib/api-client.ts';
import { formatPaise, formatTime, humanize } from '../../lib/format.ts';
import { fromGeoJson, toLeaflet } from '../../lib/geo.ts';
import { qk } from '../../lib/query-keys.ts';
import { RIDER_COLORS, RidersLayer } from './RidersLayer.tsx';

function RiderDrawerBody({ riderId }: { riderId: string }) {
  const q = useQuery({
    queryKey: qk.opsRider(riderId),
    queryFn: () => api.get<OpsRiderDetail>(`/ops/riders/${riderId}`),
  });
  if (q.isPending) return <LoadingState label="Loading rider" />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const r = q.data;
  return (
    <div className="grid gap-4 text-sm">
      <p className="flex items-center gap-2">
        <span className="text-lg font-semibold">{r.name}</span>
        <Badge status={r.status} />
      </p>
      <dl className="grid grid-cols-2 gap-2">
        <dt className="text-muted">Vehicle</dt>
        <dd>{humanize(r.vehicle)}</dd>
        <dt className="text-muted">GPS age</dt>
        <dd>{r.gpsAgeSec != null ? `${r.gpsAgeSec} s` : '—'}</dd>
        <dt className="text-muted">Active orders</dt>
        <dd>{r.activeOrders}</dd>
        <dt className="text-muted">On shift since</dt>
        <dd>{r.shiftStartedAt ? formatTime(r.shiftStartedAt) : '—'}</dd>
      </dl>
      <h3 className="font-semibold">Recent offers</h3>
      <ul className="grid gap-1">
        {r.recentOffers.map((o) => (
          <li key={o.id} className="flex justify-between">
            <span>
              {formatTime(o.sentAt)} · {formatPaise(o.payoutPaise)}
            </span>
            <Badge status={o.status} />
          </li>
        ))}
        {r.recentOffers.length === 0 && <li className="text-muted">None yet</li>}
      </ul>
    </div>
  );
}

export function LiveMap() {
  const navigate = useNavigate();
  const [riderId, setRiderId] = useState<string | null>(null);
  const [count, setCount] = useState(0);
  const onCount = useCallback((n: number) => setCount(n), []);
  const zones = useQuery({ queryKey: qk.zones, queryFn: () => api.get<Zone[]>('/ops/zones'), staleTime: 600_000 });
  const orders = useQuery({
    queryKey: qk.opsOrders({ map: true }),
    queryFn: () => api.get<{ items: OpsOrderListItem[] }>('/ops/orders?limit=100'),
    refetchInterval: 10_000,
  });
  const active = (orders.data?.items ?? []).filter((o) => !TERMINAL_ORDER_STATUSES.includes(o.status));

  return (
    <section aria-labelledby="map-heading" className="grid gap-3">
      <div className="flex flex-wrap items-center gap-3">
        <h1 id="map-heading" className="text-2xl font-semibold">
          Live map
        </h1>
        <span className="text-sm text-muted">
          {count} riders in view · {active.length} active orders
        </span>
        <ul aria-label="Legend" className="ml-auto flex gap-3 text-xs">
          {Object.entries(RIDER_COLORS).map(([s, c]) => (
            <li key={s} className="flex items-center gap-1">
              <span aria-hidden className="size-2.5 rounded-full" style={{ background: c }} />
              {humanize(s)}
            </li>
          ))}
        </ul>
      </div>
      <MapBase zoom={12} className="h-[70vh] w-full rounded-xl">
        {(zones.data ?? []).map((z) => (
          <Polygon
            key={z.id}
            positions={(z.boundary.coordinates[0] ?? []).map((pt) => toLeaflet(fromGeoJson(pt)))}
            pathOptions={{ color: '#57534e', weight: 1, fillOpacity: 0.03 }}
          >
            <Tooltip sticky>{z.name}</Tooltip>
          </Polygon>
        ))}
        {active.map((o) => (
          <CircleMarker
            key={o.id}
            center={toLeaflet(o.pickup)}
            radius={7}
            pathOptions={{ color: o.late ? '#dc2626' : '#2563eb', weight: 2, fillOpacity: 0.3 }}
            eventHandlers={{ click: () => navigate(`/ops/orders/${o.id}`) }}
          >
            <Tooltip>
              {o.restaurantName} · {humanize(o.status)}
              {o.late ? ' · late' : ''}
            </Tooltip>
          </CircleMarker>
        ))}
        <RidersLayer onSelect={setRiderId} onCount={onCount} />
      </MapBase>
      <Drawer open={riderId !== null} title="Rider" onClose={() => setRiderId(null)}>
        {riderId && <RiderDrawerBody riderId={riderId} />}
      </Drawer>
    </section>
  );
}
