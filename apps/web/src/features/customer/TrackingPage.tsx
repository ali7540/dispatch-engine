// Live order tracking (T24 AC2): the page loads /tracking once, then the socket keeps it current —
// `order:status` refetches the view, `order:rider-location` moves the rider marker and updates the ETA.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from 'react-router';
import { CircleMarker, Tooltip } from 'react-leaflet';
import { OrderRiderLocationEvent, OrderStatusEvent, SOCKET_EVENTS, type OrderTracking } from '@de/shared';
import { Badge, Button, ErrorState, LoadingState, MapBase } from '../../components/index.ts';
import { api, ApiError } from '../../lib/api-client.ts';
import { formatDuration, formatTime } from '../../lib/format.ts';
import { toLeaflet } from '../../lib/geo.ts';
import { qk } from '../../lib/query-keys.ts';
import { useOrderRoom, useSocketEvent } from '../../lib/realtime.ts';
import { StatusTimeline } from './StatusTimeline.tsx';

export function TrackingPage() {
  const { id = '' } = useParams();
  const qc = useQueryClient();
  const key = qk.tracking(id);
  const q = useQuery({ queryKey: key, queryFn: () => api.get<OrderTracking>(`/orders/${id}/tracking`) });

  useOrderRoom(id);
  useSocketEvent(SOCKET_EVENTS.orderStatus, OrderStatusEvent, (e) => {
    if (e.orderId !== id) return;
    // Show the new status at once, then refetch for the timeline/rider details.
    qc.setQueryData<OrderTracking>(key, (old) => (old && e.version > old.version ? { ...old, status: e.status } : old));
    void qc.invalidateQueries({ queryKey: key });
  });
  useSocketEvent(SOCKET_EVENTS.orderRiderLocation, OrderRiderLocationEvent, (e) => {
    if (e.orderId !== id) return;
    qc.setQueryData<OrderTracking>(key, (old) =>
      old?.rider
        ? {
            ...old,
            rider: { ...old.rider, location: { lat: e.lat, lng: e.lng }, lastPingAt: e.at },
            etaToDoorSec: old.status === 'PICKED_UP' ? Math.round(e.etaToNextStopSec) : old.etaToDoorSec,
          }
        : old,
    );
  });

  const cancel = useMutation({
    mutationFn: () => api.post(`/orders/${id}/cancel`, { reason: 'Cancelled by customer' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: key }),
  });

  if (q.isPending) return <LoadingState label="Loading your order" />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const t = q.data;

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_22rem]">
      <section aria-labelledby="track-heading" className="grid gap-4">
        <Link to="/customer/orders" className="text-sm text-muted hover:underline">
          ← My orders
        </Link>
        <div className="flex flex-wrap items-center gap-3">
          <h1 id="track-heading" className="text-2xl font-semibold">
            {t.restaurant.name}
          </h1>
          <Badge status={t.status} />
        </div>
        {t.etaToDoorSec != null && (
          <p className="text-lg">
            Arriving in about <strong>{formatDuration(t.etaToDoorSec)}</strong>
            {t.promisedAt && <span className="text-sm text-muted"> · promised by {formatTime(t.promisedAt)}</span>}
          </p>
        )}
        <MapBase center={t.rider?.location ?? t.drop} zoom={14} className="h-80 w-full rounded-xl">
          <CircleMarker center={toLeaflet(t.restaurant.location)} radius={8} pathOptions={{ color: '#57534e' }}>
            <Tooltip>{t.restaurant.name}</Tooltip>
          </CircleMarker>
          <CircleMarker center={toLeaflet(t.drop)} radius={8} pathOptions={{ color: '#047857' }}>
            <Tooltip>Your door</Tooltip>
          </CircleMarker>
          {t.rider?.location && (
            <CircleMarker
              center={toLeaflet(t.rider.location)}
              radius={10}
              pathOptions={{ color: '#c2410c', fillOpacity: 0.9 }}
            >
              <Tooltip permanent>{t.rider.firstName}</Tooltip>
            </CircleMarker>
          )}
        </MapBase>
        {t.rider && (
          <p className="text-sm text-muted">
            {t.rider.firstName} is delivering your order
            {t.rider.lastPingAt ? ` · location updated ${formatTime(t.rider.lastPingAt)}` : ''}
          </p>
        )}
      </section>
      <aside className="grid h-fit gap-4 rounded-xl border border-line bg-surface p-4">
        <h2 className="font-semibold">Progress</h2>
        <StatusTimeline status={t.status} timeline={t.timeline} />
        {t.status === 'PLACED' && (
          <>
            <Button variant="danger" busy={cancel.isPending} onClick={() => cancel.mutate()}>
              Cancel order
            </Button>
            {cancel.isError && (
              <p role="alert" className="text-sm text-red-700">
                {cancel.error instanceof ApiError ? cancel.error.message : 'Could not cancel'}
              </p>
            )}
          </>
        )}
      </aside>
    </div>
  );
}
