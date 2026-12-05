// Audit log (T27 AC3): every audited ops action with who, what, why and when.
import { useInfiniteQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import type { AuditEntry } from '@de/shared';
import { Button, EmptyState, ErrorState, LoadingState, Table } from '../../components/index.ts';
import { api } from '../../lib/api-client.ts';
import { formatTime, humanize } from '../../lib/format.ts';
import { qk } from '../../lib/query-keys.ts';

type Page = { items: AuditEntry[]; nextCursor: string | null };

export function AuditPage() {
  const q = useInfiniteQuery({
    queryKey: qk.audit,
    initialPageParam: '',
    queryFn: ({ pageParam }) => api.get<Page>(`/ops/audit?limit=50${pageParam ? `&cursor=${pageParam}` : ''}`),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  if (q.isPending) return <LoadingState label="Loading audit log" />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const rows = q.data.pages.flatMap((p) => p.items);
  return (
    <section aria-labelledby="audit-heading" className="grid gap-4">
      <h1 id="audit-heading" className="text-2xl font-semibold">
        Audit log
      </h1>
      {rows.length === 0 ? (
        <EmptyState title="No audited actions yet" />
      ) : (
        <Table
          caption="Audited ops actions, newest first"
          rows={rows}
          rowKey={(r) => r.id}
          columns={[
            { key: 'at', header: 'When', render: (r) => formatTime(r.createdAt) },
            { key: 'who', header: 'Who', render: (r) => r.actorName ?? 'system' },
            { key: 'action', header: 'Action', render: (r) => humanize(r.action) },
            {
              key: 'target',
              header: 'Target',
              render: (r) =>
                r.targetType === 'order' && r.targetId ? (
                  <Link className="font-mono underline" to={`/ops/orders/${r.targetId}`}>
                    #{r.targetId.slice(-6).toUpperCase()}
                  </Link>
                ) : (
                  `${r.targetType} ${r.targetId?.slice(-6) ?? ''}`
                ),
            },
            { key: 'reason', header: 'Reason', render: (r) => r.reason ?? '' },
          ]}
        />
      )}
      {q.hasNextPage && (
        <Button variant="secondary" busy={q.isFetchingNextPage} onClick={() => q.fetchNextPage()}>
          Load more
        </Button>
      )}
    </section>
  );
}
