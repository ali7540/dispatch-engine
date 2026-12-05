// Rider app main screen (T26, mobile-first): shift on/off, location sharing, the current offer, active tasks.
// Offers arrive by socket (`rider:offer`) with a 5 s poll as a safety net; task changes refetch the tasks.
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  OfferView,
  RiderOfferCancelledEvent,
  RiderTaskUpdatedEvent,
  SOCKET_EVENTS,
  type RiderShiftState,
  type RiderTask,
} from '@de/shared';
import { Badge, Button, EmptyState, ErrorState, LoadingState } from '../../components/index.ts';
import { api, ApiError } from '../../lib/api-client.ts';
import { formatTime } from '../../lib/format.ts';
import { qk } from '../../lib/query-keys.ts';
import { useSocketEvent } from '../../lib/realtime.ts';
import { OfferCard } from './OfferCard.tsx';
import { nextStop, TaskCard } from './TaskCard.tsx';
import { useLocationSharing, type ShareMode } from './use-location-sharing.ts';

const SIM_ALLOWED = import.meta.env.DEV || import.meta.env['VITE_SIM_MOVEMENT'] === 'true';

export function RiderHome() {
  const qc = useQueryClient();
  const [mode, setMode] = useState<ShareMode>(SIM_ALLOWED ? 'simulate' : 'gps');
  const [notice, setNotice] = useState<string | null>(null);

  const shift = useQuery({ queryKey: qk.riderShift, queryFn: () => api.get<RiderShiftState>('/rider/shift') });
  const onShift = shift.data?.onShift ?? false;
  const offer = useQuery({
    queryKey: qk.riderOffer,
    queryFn: () => api.get<OfferView | null>('/rider/offers/current'),
    enabled: onShift,
    refetchInterval: 5000,
  });
  const tasks = useQuery({
    queryKey: qk.riderTasks,
    queryFn: () => api.get<{ items: RiderTask[] }>('/rider/tasks'),
    enabled: onShift,
    refetchInterval: 10_000,
  });

  useSocketEvent(SOCKET_EVENTS.riderOffer, OfferView, (o) => qc.setQueryData(qk.riderOffer, o), onShift);
  useSocketEvent(
    SOCKET_EVENTS.riderOfferCancelled,
    RiderOfferCancelledEvent,
    (e) => {
      qc.setQueryData<OfferView | null>(qk.riderOffer, (o) => (o?.id === e.offerId ? null : o));
      setNotice('The offer was withdrawn.');
    },
    onShift,
  );
  useSocketEvent(
    SOCKET_EVENTS.riderTaskUpdated,
    RiderTaskUpdatedEvent,
    () => void qc.invalidateQueries({ queryKey: qk.riderTasks }),
    onShift,
  );

  const firstTask = tasks.data?.items[0];
  const target = firstTask ? nextStop(firstTask) : (offer.data?.restaurant.location ?? null);
  const sharing = useLocationSharing(onShift ? mode : 'off', target);

  const toggleShift = useMutation({
    mutationFn: () => api.post(onShift ? '/rider/shift/end' : '/rider/shift/start'),
    onSettled: () => qc.invalidateQueries({ queryKey: qk.riderShift }),
  });

  if (shift.isPending) return <LoadingState label="Loading your shift" />;
  if (shift.isError) return <ErrorState error={shift.error} onRetry={() => shift.refetch()} />;

  return (
    <div className="grid gap-4">
      <section aria-labelledby="shift-heading" className="grid gap-3 rounded-2xl border border-line bg-surface p-4">
        <div className="flex items-center justify-between">
          <h1 id="shift-heading" className="text-xl font-semibold">
            Shift
          </h1>
          <Badge status={shift.data.status} />
        </div>
        <Button
          large
          variant={onShift ? 'secondary' : 'primary'}
          busy={toggleShift.isPending}
          onClick={() => toggleShift.mutate()}
        >
          {onShift ? 'End shift' : 'Go online'}
        </Button>
        {toggleShift.isError && (
          <p role="alert" className="text-sm text-red-700">
            {toggleShift.error instanceof ApiError ? toggleShift.error.message : 'Could not change shift'}
          </p>
        )}
        {/* Chosen before going online, so no ping is ever sent from the wrong source (ERRORS E016). */}
        <div className="grid gap-1 text-sm">
          <label className="flex items-center gap-2">
            <span>Location</span>
            <select
              value={mode}
              onChange={(e) => setMode(e.target.value as ShareMode)}
              className="min-h-11 flex-1 rounded-lg border border-line px-2"
            >
              <option value="gps">Phone GPS</option>
              {SIM_ALLOWED && <option value="simulate">Simulate movement (demo)</option>}
            </select>
          </label>
          {onShift && (
            <p className="text-muted">
              {sharing.lastSentAt
                ? `Location sent ${formatTime(new Date(sharing.lastSentAt))}`
                : 'Waiting for location…'}
            </p>
          )}
          {onShift && sharing.error && (
            <p role="alert" className="text-red-700">
              {sharing.error}
            </p>
          )}
        </div>
      </section>

      {notice && (
        <p role="status" className="rounded-lg bg-stone-100 px-3 py-2 text-sm">
          {notice}
        </p>
      )}

      {onShift && offer.data && (
        <OfferCard
          key={offer.data.id}
          offer={offer.data}
          onExpired={() => {
            qc.setQueryData(qk.riderOffer, null);
            setNotice('The offer expired. Waiting for the next one.');
          }}
          onDone={(accepted) => {
            qc.setQueryData(qk.riderOffer, null);
            setNotice(accepted ? 'Accepted. Head to the restaurant.' : 'Declined.');
            void qc.invalidateQueries({ queryKey: qk.riderTasks });
            void qc.invalidateQueries({ queryKey: qk.riderShift });
          }}
        />
      )}

      {onShift && (
        <section aria-labelledby="tasks-heading" className="grid gap-3">
          <h2 id="tasks-heading" className="font-semibold">
            Your deliveries
          </h2>
          {tasks.isPending ? (
            <LoadingState label="Loading deliveries" />
          ) : tasks.isError ? (
            <ErrorState error={tasks.error} onRetry={() => tasks.refetch()} />
          ) : tasks.data.items.length === 0 ? (
            <EmptyState title="No active deliveries" hint="Stay online near restaurants to get offers." />
          ) : (
            tasks.data.items.map((t) => (
              <TaskCard
                key={t.orderId}
                task={t}
                here={sharing.position}
                onDone={() => {
                  void qc.invalidateQueries({ queryKey: qk.riderTasks });
                  void qc.invalidateQueries({ queryKey: qk.riderShift });
                }}
              />
            ))
          )}
        </section>
      )}
    </div>
  );
}
