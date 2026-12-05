// The order's journey as a vertical list: done steps with their time, the current step highlighted.
import type { OrderStatus } from '@de/shared';
import { formatTime, humanize } from '../../lib/format.ts';

const HAPPY_PATH: OrderStatus[] = [
  'PLACED',
  'ACCEPTED',
  'DISPATCHING',
  'ASSIGNED',
  'AT_PICKUP',
  'PICKED_UP',
  'DELIVERED',
];

const LABEL: Partial<Record<OrderStatus, string>> = {
  PLACED: 'Order placed',
  ACCEPTED: 'Restaurant is preparing it',
  DISPATCHING: 'Finding a rider',
  ASSIGNED: 'Rider on the way to the restaurant',
  AT_PICKUP: 'Rider at the restaurant',
  PICKED_UP: 'On the way to you',
  DELIVERED: 'Delivered',
  CANCELLED: 'Cancelled',
  REJECTED: 'Rejected by the restaurant',
  UNASSIGNABLE: 'Looking for riders (taking longer than usual)',
};

export interface TimelineStep {
  status: OrderStatus;
  label: string;
  at: string | null;
  state: 'done' | 'current' | 'todo';
}

/** Pure: builds the steps to show from the current status and the recorded timeline. */
export function buildSteps(current: OrderStatus, timeline: { status: OrderStatus; at: string }[]): TimelineStep[] {
  const lastAt = (s: OrderStatus) => timeline.findLast((e) => e.status === s)?.at ?? null;
  const ended = current === 'CANCELLED' || current === 'REJECTED';
  const path = ended
    ? [...timeline.map((e) => e.status).filter((s, i, all) => all.indexOf(s) === i)]
    : current === 'UNASSIGNABLE'
      ? [...HAPPY_PATH.slice(0, 3), 'UNASSIGNABLE' as const, ...HAPPY_PATH.slice(3)]
      : HAPPY_PATH;
  const idx = path.indexOf(current);
  return path.map((status, i) => ({
    status,
    label: LABEL[status] ?? humanize(status),
    at: lastAt(status),
    state: i < idx ? 'done' : i === idx ? (status === 'DELIVERED' ? 'done' : 'current') : 'todo',
  }));
}

export function StatusTimeline({
  status,
  timeline,
}: {
  status: OrderStatus;
  timeline: { status: OrderStatus; at: string }[];
}) {
  return (
    <ol aria-label="Order progress" className="grid gap-3">
      {buildSteps(status, timeline).map((s) => (
        <li
          key={s.status}
          aria-current={s.state === 'current' ? 'step' : undefined}
          className="flex items-center gap-3"
        >
          <span
            aria-hidden
            className={`size-3 rounded-full ${
              s.state === 'done' ? 'bg-emerald-600' : s.state === 'current' ? 'animate-pulse bg-brand-600' : 'bg-line'
            }`}
          />
          <span className={s.state === 'todo' ? 'text-muted' : 'font-medium'}>{s.label}</span>
          {s.at && <span className="ml-auto text-sm text-muted">{formatTime(s.at)}</span>}
        </li>
      ))}
    </ol>
  );
}
