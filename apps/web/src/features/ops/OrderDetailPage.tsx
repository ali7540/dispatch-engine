// Ops order detail (T27): summary, event timeline, offers, the decision explainer, and audited actions.
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from 'react-router';
import { OpsOrderUpdatedEvent, SOCKET_EVENTS, type OpsOrderDetail } from '@de/shared';
import { Badge, Button, ErrorState, LoadingState, Table } from '../../components/index.ts';
import { api, ApiError } from '../../lib/api-client.ts';
import { formatPaise, formatTime, humanize } from '../../lib/format.ts';
import { qk } from '../../lib/query-keys.ts';
import { useSocketEvent } from '../../lib/realtime.ts';
import { ExplainAssignment } from './copilot/ExplainAssignment.tsx';
import { DecisionTable } from './DecisionTable.tsx';
import { ReasonDialog } from './ReasonDialog.tsx';

type Action = 'reassign' | 'retry-dispatch';

export function OrderDetailPage() {
  const { id = '' } = useParams();
  const qc = useQueryClient();
  const key = qk.opsOrder(id);
  const q = useQuery({ queryKey: key, queryFn: () => api.get<OpsOrderDetail>(`/ops/orders/${id}`) });
  const [dialog, setDialog] = useState<Action | null>(null);

  useSocketEvent(SOCKET_EVENTS.opsOrderUpdated, OpsOrderUpdatedEvent, (e) => {
    if (e.orderId === id) void qc.invalidateQueries({ queryKey: key });
  });

  const act = useMutation({
    mutationFn: ({ action, reason }: { action: Action; reason: string }) =>
      api.post(`/ops/orders/${id}/${action}`, { reason }),
    onSuccess: () => {
      setDialog(null);
      void qc.invalidateQueries({ queryKey: key });
    },
  });

  if (q.isPending) return <LoadingState label="Loading order" />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const o = q.data;
  const canReassign = o.status === 'ASSIGNED' || o.status === 'AT_PICKUP';

  return (
    <div className="grid gap-6">
      <Link to="/ops/orders" className="text-sm text-muted hover:underline">
        ← Orders
      </Link>
      <header className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-semibold">
          Order <span className="font-mono">#{o.id.slice(-6).toUpperCase()}</span>
        </h1>
        <Badge status={o.status} />
        {o.late && <Badge tone="danger">Late</Badge>}
        <div className="ml-auto flex gap-2">
          {canReassign && (
            <Button variant="danger" onClick={() => setDialog('reassign')}>
              Reassign rider
            </Button>
          )}
          {o.status === 'UNASSIGNABLE' && <Button onClick={() => setDialog('retry-dispatch')}>Retry dispatch</Button>}
        </div>
      </header>

      <dl className="grid grid-cols-2 gap-3 rounded-xl border border-line bg-surface p-4 text-sm md:grid-cols-4">
        <div>
          <dt className="text-muted">Restaurant</dt>
          <dd className="font-medium">{o.restaurant.name}</dd>
        </div>
        <div>
          <dt className="text-muted">Rider</dt>
          <dd className="font-medium">{o.assignedRider?.firstName ?? '—'}</dd>
        </div>
        <div>
          <dt className="text-muted">Promised by</dt>
          <dd className="font-medium">{o.promisedAt ? formatTime(o.promisedAt) : '—'}</dd>
        </div>
        <div>
          <dt className="text-muted">Total</dt>
          <dd className="font-medium">{formatPaise(o.totalPaise)}</dd>
        </div>
      </dl>

      <section aria-labelledby="decisions-heading" className="grid gap-4">
        <h2 id="decisions-heading" className="text-lg font-semibold">
          Dispatch decisions
        </h2>
        {o.decisions.length > 0 && <ExplainAssignment orderId={o.id} />}
        {o.decisions.length === 0 ? (
          <p className="text-sm text-muted">No dispatch attempts yet.</p>
        ) : (
          o.decisions.map((d) => <DecisionTable key={d.id} decision={d} />)
        )}
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        <section aria-labelledby="offers-heading" className="grid content-start gap-2">
          <h2 id="offers-heading" className="text-lg font-semibold">
            Offers
          </h2>
          <Table
            caption="Offers sent for this order"
            rowKey={(r) => r.id}
            rows={o.offers}
            columns={[
              { key: 'n', header: 'Attempt', render: (r) => r.attemptNo },
              { key: 'rider', header: 'Rider', render: (r) => r.riderName || r.riderId.slice(-6) },
              { key: 'status', header: 'Status', render: (r) => <Badge status={r.status} /> },
              { key: 'sent', header: 'Sent', render: (r) => formatTime(r.sentAt) },
              { key: 'why', header: 'Note', render: (r) => (r.declineReason ? humanize(r.declineReason) : '') },
            ]}
          />
        </section>
        <section aria-labelledby="timeline-heading" className="grid content-start gap-2">
          <h2 id="timeline-heading" className="text-lg font-semibold">
            Timeline
          </h2>
          <ol className="grid gap-1 rounded-xl border border-line bg-surface p-3 text-sm">
            {o.timeline.map((e, i) => (
              <li key={`${e.type}-${i}`} className="flex justify-between gap-2">
                <span>{e.type}</span>
                <span className="text-muted">{formatTime(e.at)}</span>
              </li>
            ))}
          </ol>
        </section>
      </div>

      <ReasonDialog
        open={dialog !== null}
        title={dialog === 'reassign' ? 'Reassign this order' : 'Retry dispatch'}
        confirmLabel={dialog === 'reassign' ? 'Reassign' : 'Retry'}
        busy={act.isPending}
        error={act.error ? (act.error instanceof ApiError ? act.error.message : 'Action failed') : null}
        onConfirm={(reason) => dialog && act.mutate({ action: dialog, reason })}
        onClose={() => {
          setDialog(null);
          act.reset();
        }}
      />
    </div>
  );
}
