// Alerts feed (T28): history from GET /ops/alerts plus live `ops:alert` pushes added at the top.
import { useInfiniteQuery, useQueryClient, type InfiniteData } from '@tanstack/react-query';
import { Link } from 'react-router';
import { AlertView, SOCKET_EVENTS } from '@de/shared';
import { Badge, Button, EmptyState, ErrorState, LoadingState } from '../../components/index.ts';
import { api } from '../../lib/api-client.ts';
import { formatTime, humanize } from '../../lib/format.ts';
import { qk } from '../../lib/query-keys.ts';
import { useSocketEvent } from '../../lib/realtime.ts';

type Page = { items: AlertView[]; nextCursor: string | null };

const SEVERITY_TONE = { info: 'info', warn: 'warning', critical: 'danger' } as const;
const SEVERITY_LABEL = { info: 'Info', warn: 'Warning', critical: 'Critical' } as const;

export function AlertsPage() {
  const qc = useQueryClient();
  const q = useInfiniteQuery({
    queryKey: qk.alerts,
    initialPageParam: '',
    queryFn: ({ pageParam }) => api.get<Page>(`/ops/alerts?limit=50${pageParam ? `&cursor=${pageParam}` : ''}`),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });

  useSocketEvent(SOCKET_EVENTS.opsAlert, AlertView, (a) =>
    qc.setQueryData<InfiniteData<Page>>(qk.alerts, (old) => {
      if (!old || old.pages[0]?.items.some((x) => x.id === a.id)) return old;
      const [first, ...rest] = old.pages;
      return {
        ...old,
        pages: [{ items: [a, ...(first?.items ?? [])], nextCursor: first?.nextCursor ?? null }, ...rest],
      };
    }),
  );

  if (q.isPending) return <LoadingState label="Loading alerts" />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const alerts = q.data.pages.flatMap((p) => p.items);

  return (
    <section aria-labelledby="alerts-heading" className="grid gap-4">
      <h1 id="alerts-heading" className="text-2xl font-semibold">
        Alerts
      </h1>
      {alerts.length === 0 ? (
        <EmptyState title="No alerts" hint="New alerts appear here as they happen." />
      ) : (
        <ul aria-live="polite" className="grid gap-2">
          {alerts.map((a) => (
            <li
              key={a.id}
              className="flex flex-wrap items-center gap-3 rounded-xl border border-line bg-surface px-4 py-3 text-sm"
            >
              <Badge tone={SEVERITY_TONE[a.severity]}>{SEVERITY_LABEL[a.severity]}</Badge>
              <span className="font-medium">{humanize(a.type)}</span>
              <span className="text-muted">{a.message}</span>
              <span className="ml-auto flex items-center gap-3 text-muted">
                {a.orderId && (
                  <Link className="font-mono underline" to={`/ops/orders/${a.orderId}`}>
                    #{a.orderId.slice(-6).toUpperCase()}
                  </Link>
                )}
                {formatTime(a.createdAt)}
              </span>
            </li>
          ))}
        </ul>
      )}
      {q.hasNextPage && (
        <Button variant="secondary" busy={q.isFetchingNextPage} onClick={() => q.fetchNextPage()}>
          Load more
        </Button>
      )}
    </section>
  );
}
