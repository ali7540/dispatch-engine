// Today's earnings (GET /rider/earnings, API §6). The date is the rider's local (IST) day.
import { useQuery } from '@tanstack/react-query';
import { ErrorState, LoadingState } from '../../components/index.ts';
import { api } from '../../lib/api-client.ts';
import { formatDuration, formatPaise } from '../../lib/format.ts';
import { qk } from '../../lib/query-keys.ts';

interface Earnings {
  date: string;
  deliveries: number;
  payoutPaise: number;
  onlineSec: number;
}

const todayIst = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }); // YYYY-MM-DD

export function EarningsPage() {
  const date = todayIst();
  const q = useQuery({
    queryKey: qk.riderEarnings(date),
    queryFn: () => api.get<Earnings>(`/rider/earnings?date=${date}`),
  });

  if (q.isPending) return <LoadingState label="Loading earnings" />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const e = q.data;
  const stats = [
    { label: 'Earned today', value: formatPaise(e.payoutPaise) },
    { label: 'Deliveries', value: String(e.deliveries) },
    { label: 'Time online', value: formatDuration(e.onlineSec) },
  ];
  return (
    <section aria-labelledby="earnings-heading">
      <h1 id="earnings-heading" className="mb-4 text-xl font-semibold">
        Earnings
      </h1>
      <dl className="grid gap-3">
        {stats.map((s) => (
          <div key={s.label} className="rounded-2xl border border-line bg-surface p-4">
            <dt className="text-sm text-muted">{s.label}</dt>
            <dd className="text-2xl font-semibold">{s.value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
