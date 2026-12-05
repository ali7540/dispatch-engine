// Ops analytics (KPIs + time series, cached 30 s), dispatch config (versioned + audited) and alerts (T28).
import { createHash } from 'node:crypto';
import type {
  AlertView,
  AnalyticsSummary,
  DispatchConfigView,
  DispatchWeights,
  EtaAccuracy,
  Timeseries,
  TimeseriesMetric,
  UpdateDispatchConfigRequest,
} from '@de/shared';
import type { AppDeps } from '../../deps.ts';
import { many, one, withTx } from '../../db/pool.ts';
import { AppError } from '../../lib/errors.ts';
import { decodeCursor, encodeCursor } from '../../lib/http.ts';
import { keys } from '../../redis/keys.ts';
import * as dispatchRepo from '../dispatch/repo.ts';
import * as etaRepo from '../eta/repo.ts';
import * as repo from './repo.ts';

/** Analytics answers may be up to 30 s old (TASKS T28); keeps dashboards cheap when many ops tabs are open. */
export const ANALYTICS_CACHE_SEC = 30;
const DEFAULT_WINDOW_MS = 24 * 3600_000;
const MAX_WINDOW_MS = 31 * 24 * 3600_000;
const BUCKET_MS = { '5m': 300_000, '15m': 900_000, '1h': 3_600_000 } as const;
const MAX_POINTS = 2000;
const COUNT_METRICS: readonly TimeseriesMetric[] = ['orders', 'delivered'];

const round = (v: number | null, dp = 1) => (v == null ? null : Math.round(v * 10 ** dp) / 10 ** dp);

export function createAnalyticsService(deps: AppDeps) {
  const { db, redis, clock } = deps;

  /** Defaults to the last 24 h ending at the current minute (so repeated calls share a cache entry). */
  function range(q: { from?: string | undefined; to?: string | undefined; zoneId?: string | undefined }): repo.Range {
    const minute = Math.floor(clock.now().getTime() / 60_000) * 60_000;
    const to = q.to ? new Date(q.to) : new Date(minute);
    const from = q.from ? new Date(q.from) : new Date(to.getTime() - DEFAULT_WINDOW_MS);
    if (from >= to) throw new AppError('VALIDATION_ERROR', '`from` must be before `to`');
    if (to.getTime() - from.getTime() > MAX_WINDOW_MS)
      throw new AppError('VALIDATION_ERROR', 'The time range can be at most 31 days');
    return { from, to, zoneId: q.zoneId ?? null };
  }

  async function cached<T>(parts: unknown[], compute: () => Promise<T>): Promise<T> {
    const key = keys.analyticsCache(createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 32));
    const hit = await redis.get(key);
    if (hit) return JSON.parse(hit) as T;
    const value = await compute();
    await redis.set(key, JSON.stringify(value), 'EX', ANALYTICS_CACHE_SEC);
    return value;
  }

  return {
    async summary(q: {
      from?: string | undefined;
      to?: string | undefined;
      zoneId?: string | undefined;
    }): Promise<AnalyticsSummary> {
      const r = range(q);
      return cached(['summary', r], async () => {
        const [o, unassignable, offers, latency, util] = await Promise.all([
          repo.orderKpis(db, r),
          repo.unassignableCount(db, r),
          repo.offerKpis(db, r),
          repo.dispatchLatency(db, r),
          repo.utilisation(db, r),
        ]);
        return {
          from: r.from.toISOString(),
          to: r.to.toISOString(),
          zoneId: r.zoneId,
          orders: o.orders,
          delivered: o.delivered,
          cancelled: o.cancelled,
          unassignable,
          deliveryP50Sec: round(o.p50, 0),
          deliveryP90Sec: round(o.p90, 0),
          latePct: round(o.latePct),
          riderWaitAvgSec: round(o.riderWait, 0),
          foodWaitAvgSec: round(o.foodWait, 0),
          offerAcceptancePct: offers.sent ? round((100 * offers.accepted) / offers.sent) : null,
          offersPerAssignedOrder: o.assigned ? round(offers.sent / o.assigned, 2) : null,
          utilisationPct: round(util),
          dispatchLatencyP50Ms: round(latency.p50, 2),
          dispatchLatencyP95Ms: round(latency.p95, 2),
          dispatchLatencyP99Ms: round(latency.p99, 2),
        };
      });
    },

    /** Every bucket in the range is present: counts default to 0, rates/percentiles to null (no data). */
    async timeseries(q: {
      metric: TimeseriesMetric;
      bucket: '5m' | '15m' | '1h';
      from?: string | undefined;
      to?: string | undefined;
      zoneId?: string | undefined;
    }): Promise<Timeseries> {
      const r = range(q);
      const step = BUCKET_MS[q.bucket];
      if ((r.to.getTime() - r.from.getTime()) / step > MAX_POINTS)
        throw new AppError('VALIDATION_ERROR', 'Too many points: use a larger bucket or a shorter range');
      return cached(['series', q.metric, q.bucket, r], async () => {
        const rows = await repo.series(db, q.metric, q.bucket, r);
        const byT = new Map(rows.map((x) => [x.t.getTime(), x.value]));
        const fill = COUNT_METRICS.includes(q.metric) ? 0 : null;
        const points = [];
        for (let t = r.from.getTime(); t < r.to.getTime(); t += step)
          points.push({ t: new Date(t).toISOString(), value: round(byT.get(t) ?? fill, 2) });
        return { metric: q.metric, bucket: q.bucket, points };
      });
    },

    /** Online ETA accuracy (legs that reached the restaurant in the range), per model version. */
    async etaAccuracy(q: { from?: string | undefined; to?: string | undefined }): Promise<EtaAccuracy> {
      const r = range(q);
      const rows = await etaRepo.accuracy(db, r.from, r.to);
      return {
        from: r.from.toISOString(),
        to: r.to.toISOString(),
        items: rows.map((x) => ({
          modelVersion: x.model_version,
          n: x.n,
          maeSec: x.mae_sec,
          baselineMaeSec: x.baseline_mae_sec,
        })),
      };
    },

    async config(): Promise<DispatchConfigView> {
      const c = await dispatchRepo.getConfig(db);
      const meta = await one<{ reason: string; updated_at: Date; name: string | null }>(
        db,
        `SELECT c.reason, c.updated_at, u.name FROM dispatch_config c LEFT JOIN users u ON u.id = c.updated_by
          WHERE c.version = $1`,
        [c.version],
      );
      return {
        version: c.version,
        strategy: c.strategy,
        weights: c.weights as DispatchWeights,
        reason: meta?.reason ?? null,
        updatedBy: meta?.name ?? null,
        updatedAt: meta?.updated_at.toISOString() ?? null,
      };
    },

    /** New version (never edits an old one), audited in the same transaction. Dispatch reads it on its next attempt. */
    async updateConfig(opsUserId: string, body: UpdateDispatchConfigRequest): Promise<DispatchConfigView> {
      const now = clock.now();
      await withTx(db, async (tx) => {
        const before = await dispatchRepo.getConfig(tx);
        const row = await one<{ version: number }>(
          tx,
          `INSERT INTO dispatch_config (strategy, weights, reason, updated_by, updated_at)
           VALUES ($1, $2, $3, $4, $5) RETURNING version`,
          [body.strategy, JSON.stringify(body.weights), body.reason, opsUserId, now],
        );
        await dispatchRepo.insertAudit(tx, {
          actorUserId: opsUserId,
          action: 'UPDATE_DISPATCH_CONFIG',
          targetType: 'dispatch_config',
          targetId: null,
          reason: body.reason,
          details: {
            fromVersion: before.version,
            toVersion: row!.version,
            strategy: { from: before.strategy, to: body.strategy },
            weights: { from: before.weights, to: body.weights },
          },
          at: now,
        });
      });
      return this.config();
    },

    async alerts(
      cursor: string | undefined,
      limit: number,
    ): Promise<{ items: AlertView[]; nextCursor: string | null }> {
      const before = decodeCursor<{ createdAt: string; id: string }>(cursor);
      const rows = await many<{
        id: string;
        type: string;
        severity: AlertView['severity'];
        order_id: string | null;
        rider_id: string | null;
        message: string;
        created_at: Date;
        resolved_at: Date | null;
      }>(
        db,
        `SELECT id, type, severity, order_id, rider_id, message, created_at, resolved_at FROM alerts
          WHERE ($1::timestamptz IS NULL OR (created_at, id) < ($1::timestamptz, $2::uuid))
          ORDER BY created_at DESC, id DESC LIMIT $3`,
        [before?.createdAt ?? null, before?.id ?? null, limit + 1],
      );
      const page = rows.slice(0, limit);
      const last = page.at(-1);
      return {
        items: page.map(toAlertView),
        nextCursor:
          rows.length > limit && last ? encodeCursor({ createdAt: last.created_at.toISOString(), id: last.id }) : null,
      };
    },
  };
}

export function toAlertView(a: {
  id: string;
  type: string;
  severity: AlertView['severity'];
  order_id: string | null;
  rider_id: string | null;
  message: string;
  created_at: Date;
  resolved_at: Date | null;
}): AlertView {
  return {
    id: a.id,
    type: a.type,
    severity: a.severity,
    orderId: a.order_id,
    riderId: a.rider_id,
    message: a.message,
    createdAt: a.created_at.toISOString(),
    resolvedAt: a.resolved_at?.toISOString() ?? null,
  };
}
