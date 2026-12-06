// Ops live map (T27): zone outlines, live riders (canvas layer), active orders at their restaurants,
// and a drawer with rider details. Clicking an order opens its detail page.
import { useCallback, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router';
import { CircleMarker, Polygon, Tooltip } from 'react-leaflet';
import {
  TERMINAL_ORDER_STATUSES,
  type DemandForecastView,
  type OpsOrderListItem,
  type OpsRiderDetail,
  type SuspendRiderResponse,
  type Zone,
} from '@de/shared';
import { Badge, Button, Drawer, ErrorState, LoadingState, MapBase } from '../../components/index.ts';
import { api, ApiError } from '../../lib/api-client.ts';
import { formatPaise, formatTime, humanize } from '../../lib/format.ts';
import { fromGeoJson, toLeaflet } from '../../lib/geo.ts';
import { qk } from '../../lib/query-keys.ts';
import { DEMAND_RAMP, demandColor } from './demand.ts';
import { RIDER_COLORS, RidersLayer } from './RidersLayer.tsx';
import { ReasonDialog } from './ReasonDialog.tsx';

export function RiderDrawerBody({ riderId }: { riderId: string }) {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: qk.opsRider(riderId),
    queryFn: () => api.get<OpsRiderDetail>(`/ops/riders/${riderId}`),
  });
  const [confirming, setConfirming] = useState(false);
  // Suspension (T36) is audited and takes the rider offline; their unpicked orders are re-dispatched.
  const suspend = useMutation({
    mutationFn: (reason: string) => api.post<SuspendRiderResponse>(`/ops/riders/${riderId}/suspend`, { reason }),
    onSuccess: () => {
      setConfirming(false);
      void qc.invalidateQueries({ queryKey: qk.opsRider(riderId) });
    },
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
      {r.accountStatus === 'SUSPENDED' ? (
        <p role="status" className="rounded-lg bg-stone-100 px-3 py-2">
          Suspended
          {suspend.data &&
            ` · ${suspend.data.redispatchedOrderIds.length} order(s) re-dispatched, ${suspend.data.alertedOrderIds.length} with food in the bag (alert raised)`}
        </p>
      ) : (
        <Button variant="danger" onClick={() => setConfirming(true)}>
          Suspend rider
        </Button>
      )}
      <ReasonDialog
        open={confirming}
        title={`Suspend ${r.name}`}
        confirmLabel="Suspend"
        busy={suspend.isPending}
        error={suspend.error ? (suspend.error instanceof ApiError ? suspend.error.message : 'Suspend failed') : null}
        onConfirm={(reason) => suspend.mutate(reason)}
        onClose={() => {
          setConfirming(false);
          suspend.reset();
        }}
      />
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
  const [showDemand, setShowDemand] = useState(true);
  const demand = useQuery({
    queryKey: qk.demand,
    queryFn: () => api.get<DemandForecastView>('/ops/demand/forecast?horizonMin=60'),
    refetchInterval: 60_000,
  });
  const forecastByZone = new Map((demand.data?.zones ?? []).map((z) => [z.zoneId, z]));
  const maxForecast = Math.max(0, ...(demand.data?.zones ?? []).map((z) => z.predictedTotal));
  const suggestions = (demand.data?.zones ?? []).filter((z) => z.suggestion);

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
        {(zones.data ?? []).map((z) => {
          const f = forecastByZone.get(z.id);
          return (
            <Polygon
              key={z.id}
              positions={(z.boundary.coordinates[0] ?? []).map((pt) => toLeaflet(fromGeoJson(pt)))}
              pathOptions={{
                color: '#57534e',
                weight: 1,
                fillColor: showDemand && f ? demandColor(f.predictedTotal, maxForecast) : '#57534e',
                fillOpacity: showDemand && f ? 0.45 : 0.03,
              }}
            >
              <Tooltip sticky>
                {z.name}
                {f && ` · ${f.predictedTotal} orders forecast · ${f.availableRiders} idle riders`}
              </Tooltip>
            </Polygon>
          );
        })}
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
      <section
        aria-labelledby="demand-heading"
        className="grid gap-2 rounded-xl border border-line bg-surface p-4 text-sm"
      >
        <div className="flex flex-wrap items-center gap-3">
          <h2 id="demand-heading" className="font-semibold">
            Demand next 60 min
          </h2>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={showDemand} onChange={(e) => setShowDemand(e.target.checked)} />
            Show on map
          </label>
          <span className="text-muted">
            {demand.data?.modelVersion
              ? `model ${demand.data.modelVersion}, updated ${demand.data.generatedAt ? formatTime(demand.data.generatedAt) : '—'}`
              : 'no forecast yet (the worker refreshes every 5 min)'}
          </span>
          <span aria-hidden className="ml-auto flex items-center gap-1 text-xs text-muted">
            0
            {DEMAND_RAMP.map((c) => (
              <span key={c} className="h-3 w-4" style={{ background: c }} />
            ))}
            {Math.round(maxForecast)} orders
          </span>
        </div>
        {suggestions.length === 0 ? (
          <p className="text-muted">No zone is short of riders for the forecast.</p>
        ) : (
          <ul aria-label="Repositioning suggestions" className="grid gap-1">
            {suggestions.map((z) => (
              <li key={z.zoneId} className="rounded-lg bg-amber-50 px-3 py-2 text-amber-900">
                {z.suggestion!.message} <span className="text-amber-800">(advice only; nothing is moved)</span>
              </li>
            ))}
          </ul>
        )}
      </section>
      <Drawer open={riderId !== null} title="Rider" onClose={() => setRiderId(null)}>
        {riderId && <RiderDrawerBody riderId={riderId} />}
      </Drawer>
    </section>
  );
}
