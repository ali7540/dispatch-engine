// One active delivery with its next step (T26). "Picked up" stays disabled, with the reason shown, until the
// restaurant marks the food ready; a geofence refusal shows how far away the rider is (AC3).
import { useMutation } from '@tanstack/react-query';
import type { RiderTask } from '@de/shared';
import { Badge, Button } from '../../components/index.ts';
import { api, ApiError } from '../../lib/api-client.ts';
import { formatDistance, formatPaise } from '../../lib/format.ts';
import type { LatLng } from '../../lib/geo.ts';
import { directionsUrl, distanceM } from './movement.ts';

const STEP = {
  ARRIVE_PICKUP: { path: 'arrived-pickup', label: 'Arrived at restaurant' },
  PICK_UP: { path: 'picked-up', label: 'Picked up' },
  DELIVER: { path: 'delivered', label: 'Delivered' },
} as const;

/** Where the rider is heading for this task. */
export const nextStop = (t: RiderTask): LatLng => (t.nextAction === 'DELIVER' ? t.drop : t.restaurant.location);

export function geofenceMessage(e: unknown): string {
  if (!(e instanceof ApiError)) return 'Something went wrong';
  const d = e.details?.['distanceM'];
  return typeof d === 'number' ? `${e.message} You are ${formatDistance(d)} away.` : e.message;
}

export function TaskCard({ task, here, onDone }: { task: RiderTask; here: LatLng | null; onDone: () => void }) {
  const step = STEP[task.nextAction];
  const act = useMutation({ mutationFn: () => api.post(`/orders/${task.orderId}/${step.path}`), onSuccess: onDone });
  const stop = nextStop(task);
  const blocked =
    task.nextAction === 'PICK_UP' && !task.foodReady ? 'Waiting for the restaurant to mark the food ready' : null;

  return (
    <article
      aria-label={`Delivery ${task.orderId.slice(-6)}`}
      className="grid gap-3 rounded-2xl border border-line bg-surface p-4"
    >
      <header className="flex items-center justify-between">
        <h2 className="font-semibold">
          {task.nextAction === 'DELIVER' ? 'Deliver to customer' : task.restaurant.name}
        </h2>
        <Badge status={task.status} />
      </header>
      <p className="text-sm">
        {task.nextAction === 'DELIVER' ? task.dropAddress : 'Pick up from the restaurant'}
        {here && <span className="text-muted"> · {formatDistance(distanceM(here, stop))} away</span>}
      </p>
      <p className="text-sm text-muted">
        Earning {formatPaise(task.payoutPaise)}
        {task.nextAction !== 'DELIVER' && ` · food ${task.foodReady ? 'ready' : 'being prepared'}`}
      </p>
      <a
        href={directionsUrl(stop)}
        target="_blank"
        rel="noreferrer"
        className="inline-flex min-h-11 items-center justify-center rounded-lg border border-line text-sm font-medium hover:bg-canvas"
      >
        Navigate ↗
      </a>
      <Button
        large
        busy={act.isPending}
        disabled={!!blocked}
        onClick={() => act.mutate()}
        aria-describedby={blocked ? `why-${task.orderId}` : undefined}
      >
        {step.label}
      </Button>
      {blocked && (
        <p id={`why-${task.orderId}`} className="text-sm text-muted">
          {blocked}
        </p>
      )}
      {act.isError && (
        <p role="alert" className="text-sm text-red-700">
          {geofenceMessage(act.error)}
        </p>
      )}
    </article>
  );
}
