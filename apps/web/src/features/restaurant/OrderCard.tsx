// One order in the kitchen queue with the actions its status allows. Any server refusal (e.g. marking a
// cancelled order ready) is shown with the server's own message (T25 AC2).
import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { REJECT_REASONS, type Order, type RejectReason } from '@de/shared';
import { Badge, Button } from '../../components/index.ts';
import { api, ApiError } from '../../lib/api-client.ts';
import { formatPaise, formatTime, humanize } from '../../lib/format.ts';
import { canMarkReady } from './queue.ts';

const PREP_CHOICES_MIN = [5, 10, 15, 20, 30, 45, 60]; // API: prepSec 300..3600

export function OrderCard({
  order,
  defaultPrepSec,
  onChanged,
}: {
  order: Order;
  defaultPrepSec: number;
  onChanged: (o: Order) => void;
}) {
  const [prepMin, setPrepMin] = useState(Math.round(defaultPrepSec / 60));
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState<RejectReason>('TOO_BUSY');
  const act = useMutation({
    mutationFn: ({ path, body, method = 'post' }: { path: string; body?: unknown; method?: 'post' | 'patch' }) =>
      api[method]<Order>(`/orders/${order.id}/${path}`, body),
    onSuccess: onChanged,
  });
  const run = (path: string, body?: unknown, method?: 'post' | 'patch') =>
    act.mutate({ path, body, ...(method ? { method } : {}) });

  const shortId = order.id.slice(-6).toUpperCase();
  return (
    <article
      aria-label={`Order ${shortId}`}
      className="grid gap-2 rounded-xl border border-line bg-surface p-3 text-sm shadow-sm"
    >
      <header className="flex items-center justify-between gap-2">
        <span className="font-mono font-semibold">#{shortId}</span>
        <Badge status={order.status} />
      </header>
      <ul>
        {order.items.map((i) => (
          <li key={i.menuItemId}>
            {i.quantity} × {i.name}
          </li>
        ))}
      </ul>
      {order.note && <p className="rounded bg-amber-50 px-2 py-1 text-amber-900">Note: {order.note}</p>}
      <p className="text-muted">
        Placed {formatTime(order.placedAt)} · {formatPaise(order.itemsTotalPaise)}
        {order.readyAtEstimate && !order.foodReadyAt && ` · ready by ${formatTime(order.readyAtEstimate)}`}
        {order.assignedRider && ` · rider ${order.assignedRider.firstName}`}
      </p>

      {order.status === 'PLACED' && !rejecting && (
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1">
            <span>Prep</span>
            <select
              value={prepMin}
              onChange={(e) => setPrepMin(Number(e.target.value))}
              className="rounded border border-line px-1 py-1"
            >
              {[...new Set([...PREP_CHOICES_MIN, prepMin])]
                .sort((a, b) => a - b)
                .map((m) => (
                  <option key={m} value={m}>
                    {m} min
                  </option>
                ))}
            </select>
          </label>
          <Button busy={act.isPending} onClick={() => run('accept', { prepSec: prepMin * 60 })}>
            Accept
          </Button>
          <Button variant="ghost" onClick={() => setRejecting(true)}>
            Reject
          </Button>
        </div>
      )}
      {order.status === 'PLACED' && rejecting && (
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Reject reason"
            value={reason}
            onChange={(e) => setReason(e.target.value as RejectReason)}
            className="rounded border border-line px-1 py-1"
          >
            {REJECT_REASONS.map((r) => (
              <option key={r} value={r}>
                {humanize(r)}
              </option>
            ))}
          </select>
          <Button variant="danger" busy={act.isPending} onClick={() => run('reject', { reason })}>
            Confirm reject
          </Button>
          <Button variant="ghost" onClick={() => setRejecting(false)}>
            Back
          </Button>
        </div>
      )}
      {canMarkReady(order) && (
        <div className="flex flex-wrap items-center gap-2">
          <Button busy={act.isPending} onClick={() => run('ready')}>
            Mark ready
          </Button>
          <Button
            variant="secondary"
            disabled={act.isPending || (order.prepSec ?? 0) + 300 > 3600}
            onClick={() => run('prep-time', { prepSec: (order.prepSec ?? defaultPrepSec) + 300 }, 'patch')}
          >
            +5 min
          </Button>
        </div>
      )}
      {act.isError && (
        <p role="alert" className="text-red-700">
          {act.error instanceof ApiError ? act.error.message : 'Action failed'}
        </p>
      )}
    </article>
  );
}
