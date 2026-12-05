// Ops analytics (T28): range + zone filters in one row, KPI tiles, then one small chart per metric.
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { AnalyticsSummary, Timeseries, TimeseriesMetric, Zone } from '@de/shared';
import { ErrorState, LoadingState } from '../../components/index.ts';
import { LineChart } from '../../components/LineChart.tsx';
import { api } from '../../lib/api-client.ts';
import { formatDuration, formatTime } from '../../lib/format.ts';
import { qk } from '../../lib/query-keys.ts';

const RANGES = [
  { label: 'Last hour', ms: 3_600_000, bucket: '5m' },
  { label: 'Last 6 hours', ms: 6 * 3_600_000, bucket: '15m' },
  { label: 'Last 24 hours', ms: 24 * 3_600_000, bucket: '1h' },
] as const;

const CHARTS: { metric: TimeseriesMetric; title: string; format: (v: number) => string }[] = [
  { metric: 'orders', title: 'Orders placed', format: (v) => String(Math.round(v)) },
  { metric: 'late_pct', title: 'Late deliveries %', format: (v) => `${v.toFixed(0)}%` },
  { metric: 'delivery_p50_sec', title: 'Median delivery time', format: (v) => `${Math.round(v / 60)}m` },
  { metric: 'acceptance_pct', title: 'Offer acceptance %', format: (v) => `${v.toFixed(0)}%` },
  { metric: 'dispatch_p95_ms', title: 'Dispatch latency p95 (ms)', format: (v) => v.toFixed(1) },
];

const pct = (v: number | null) => (v == null ? '—' : `${v.toFixed(1)}%`);
const secs = (v: number | null) => (v == null ? '—' : formatDuration(v));

/** Range ending at the current minute, so the server cache (30 s) is shared between refreshes. */
function windowFor(ms: number) {
  const to = new Date(Math.floor(Date.now() / 60_000) * 60_000);
  return { from: new Date(to.getTime() - ms).toISOString(), to: to.toISOString() };
}

export function AnalyticsPage() {
  const [rangeIdx, setRangeIdx] = useState(2);
  const [zoneId, setZoneId] = useState('');
  const range = RANGES[rangeIdx]!;
  const params = (extra: Record<string, string> = {}) => {
    const p = new URLSearchParams({ ...windowFor(range.ms), ...extra });
    if (zoneId) p.set('zoneId', zoneId);
    return p.toString();
  };
  const key = { range: range.label, zoneId };
  const zones = useQuery({ queryKey: qk.zones, queryFn: () => api.get<Zone[]>('/ops/zones'), staleTime: 600_000 });
  const summary = useQuery({
    queryKey: qk.analytics('summary', key),
    queryFn: () => api.get<AnalyticsSummary>(`/ops/analytics/summary?${params()}`),
    refetchInterval: 30_000,
  });

  const select = 'rounded-lg border border-line bg-surface px-2 py-1.5 text-sm';
  const s = summary.data;
  const tiles = s
    ? [
        { label: 'Orders', value: String(s.orders), hint: `${s.delivered} delivered · ${s.cancelled} cancelled` },
        { label: 'Median delivery', value: secs(s.deliveryP50Sec), hint: `p90 ${secs(s.deliveryP90Sec)}` },
        { label: 'Late', value: pct(s.latePct), hint: 'of delivered orders' },
        {
          label: 'Offer acceptance',
          value: pct(s.offerAcceptancePct),
          hint: `${s.offersPerAssignedOrder ?? '—'} offers per assigned order`,
        },
        { label: 'Rider wait at pickup', value: secs(s.riderWaitAvgSec), hint: `food waits ${secs(s.foodWaitAvgSec)}` },
        { label: 'Unassignable', value: String(s.unassignable), hint: 'orders that ran out of riders' },
        { label: 'Utilisation', value: pct(s.utilisationPct), hint: 'busy time / online time (approx.)' },
        {
          label: 'Dispatch p95',
          value: s.dispatchLatencyP95Ms == null ? '—' : `${s.dispatchLatencyP95Ms} ms`,
          hint: `p50 ${s.dispatchLatencyP50Ms ?? '—'} · p99 ${s.dispatchLatencyP99Ms ?? '—'} ms`,
        },
      ]
    : [];

  return (
    <section aria-labelledby="analytics-heading" className="grid gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <h1 id="analytics-heading" className="text-2xl font-semibold">
          Analytics
        </h1>
        <label className="ml-auto flex items-center gap-2 text-sm">
          Range
          <select className={select} value={rangeIdx} onChange={(e) => setRangeIdx(Number(e.target.value))}>
            {RANGES.map((r, i) => (
              <option key={r.label} value={i}>
                {r.label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2 text-sm">
          Zone
          <select className={select} value={zoneId} onChange={(e) => setZoneId(e.target.value)}>
            <option value="">All zones</option>
            {(zones.data ?? []).map((z) => (
              <option key={z.id} value={z.id}>
                {z.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      {summary.isPending ? (
        <LoadingState label="Loading KPIs" />
      ) : summary.isError ? (
        <ErrorState error={summary.error} onRetry={() => summary.refetch()} />
      ) : (
        <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {tiles.map((tile) => (
            <div key={tile.label} className="rounded-xl border border-line bg-surface p-3">
              <dt className="text-sm text-muted">{tile.label}</dt>
              <dd className="text-2xl font-semibold tabular-nums">{tile.value}</dd>
              <dd className="text-xs text-muted">{tile.hint}</dd>
            </div>
          ))}
        </dl>
      )}
      <div className="grid gap-3 lg:grid-cols-2">
        {CHARTS.map((c) => (
          <MetricChart key={c.metric} {...c} bucket={range.bucket} query={params} cacheKey={key} />
        ))}
      </div>
    </section>
  );
}

function MetricChart({
  metric,
  title,
  format,
  bucket,
  query,
  cacheKey,
}: {
  metric: TimeseriesMetric;
  title: string;
  format: (v: number) => string;
  bucket: string;
  query: (extra?: Record<string, string>) => string;
  cacheKey: Record<string, string>;
}) {
  const q = useQuery({
    queryKey: qk.analytics(metric, cacheKey),
    queryFn: () => api.get<Timeseries>(`/ops/analytics/timeseries?${query({ metric, bucket })}`),
    refetchInterval: 30_000,
  });
  if (q.isPending) return <LoadingState label={`Loading ${title.toLowerCase()}`} />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  return <LineChart title={title} points={q.data.points} format={format} formatTime={formatTime} />;
}
