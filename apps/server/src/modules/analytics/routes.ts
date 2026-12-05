// Ops analytics, dispatch config and alerts — docs/API.md §7 (T28). Ops only.
import { Router } from 'express';
import { AnalyticsQuery, PaginationQuery, TimeseriesQuery, UpdateDispatchConfigRequest } from '@de/shared';
import type { AppDeps } from '../../deps.ts';
import { parseBody, parseQuery } from '../../lib/http.ts';
import { currentUser, requireAuth, requireRole } from '../auth/middleware.ts';
import { createAnalyticsService } from './service.ts';

export function analyticsRoutes(deps: AppDeps): Router {
  const r = Router();
  const svc = createAnalyticsService(deps);
  const opsOnly = [requireAuth(deps), requireRole('ops')];

  r.get('/ops/analytics/summary', ...opsOnly, async (req, res) => {
    res.json(await svc.summary(parseQuery(AnalyticsQuery, req)));
  });

  r.get('/ops/analytics/timeseries', ...opsOnly, async (req, res) => {
    res.json(await svc.timeseries(parseQuery(TimeseriesQuery, req)));
  });

  r.get('/ops/analytics/eta-accuracy', ...opsOnly, async (req, res) => {
    const { from, to } = parseQuery(AnalyticsQuery, req);
    res.json(await svc.etaAccuracy({ from, to }));
  });

  r.get('/ops/config/dispatch', ...opsOnly, async (_req, res) => {
    res.json(await svc.config());
  });

  r.put('/ops/config/dispatch', ...opsOnly, async (req, res) => {
    res.json(await svc.updateConfig(currentUser(req).id, parseBody(UpdateDispatchConfigRequest, req)));
  });

  r.get('/ops/alerts', ...opsOnly, async (req, res) => {
    const q = parseQuery(PaginationQuery, req);
    res.json(await svc.alerts(q.cursor, q.limit));
  });

  return r;
}
