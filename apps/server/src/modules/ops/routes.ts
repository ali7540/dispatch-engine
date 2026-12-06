// Ops console endpoints — docs/API.md §7 (T27; live riders, zone stats and suspension T36). Every route is ops-only; actions that change state are audited.
import { Router } from 'express';
import {
  IdParam,
  OpsOrdersQuery,
  OpsRidersQuery,
  PaginationQuery,
  ReassignRequest,
  SuspendRiderRequest,
  ZoneStatsQuery,
} from '@de/shared';
import type { AppDeps } from '../../deps.ts';
import { parseBody, parseParams, parseQuery } from '../../lib/http.ts';
import { currentUser, requireAuth, requireRole } from '../auth/middleware.ts';
import type { DispatchEngine } from '../dispatch/engine.ts';
import { createOpsLiveService } from './live-service.ts';
import { createOpsService } from './service.ts';

export function opsRoutes(deps: AppDeps, engine: DispatchEngine): Router {
  const r = Router();
  const svc = createOpsService(deps);
  const live = createOpsLiveService(deps, engine);
  const opsOnly = [requireAuth(deps), requireRole('ops')];

  r.get('/ops/orders', ...opsOnly, async (req, res) => {
    res.json(await svc.listOrders(parseQuery(OpsOrdersQuery, req)));
  });

  r.get('/ops/orders/:id', ...opsOnly, async (req, res) => {
    res.json(await svc.orderDetail(parseParams(IdParam, req).id));
  });

  r.post('/ops/orders/:id/reassign', ...opsOnly, async (req, res) => {
    const { reason } = parseBody(ReassignRequest, req);
    await engine.reassignByOps(parseParams(IdParam, req).id, currentUser(req).id, reason, req.requestId);
    res.status(202).json({ status: 'DISPATCHING' });
  });

  r.get('/ops/zones', ...opsOnly, async (_req, res) => {
    res.json(await svc.zones());
  });

  r.get('/ops/zones/:id/stats', ...opsOnly, async (req, res) => {
    res.json(await live.zoneStats(parseParams(IdParam, req).id, parseQuery(ZoneStatsQuery, req)));
  });

  r.get('/ops/riders', ...opsOnly, async (req, res) => {
    res.json(await live.listRiders(parseQuery(OpsRidersQuery, req)));
  });

  r.post('/ops/riders/:id/suspend', ...opsOnly, async (req, res) => {
    const { reason } = parseBody(SuspendRiderRequest, req);
    res.json(await live.suspendRider(parseParams(IdParam, req).id, currentUser(req).id, reason, req.requestId));
  });

  r.get('/ops/riders/:id', ...opsOnly, async (req, res) => {
    res.json(await svc.riderDetail(parseParams(IdParam, req).id));
  });

  r.get('/ops/audit', ...opsOnly, async (req, res) => {
    const q = parseQuery(PaginationQuery, req);
    res.json(await svc.audit(q.cursor, q.limit));
  });

  return r;
}
