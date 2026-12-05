// Rider endpoints (Phase 1: shift + location) — docs/API.md §6.
import { Router } from 'express';
import { LocationBatchRequest, LocationPing } from '@de/shared';
import type { AppDeps } from '../../deps.ts';
import { parseBody } from '../../lib/http.ts';
import { LIMITS, rateLimit } from '../../lib/rate-limit.ts';
import { currentUser, requireAuth, requireRole } from '../auth/middleware.ts';
import { createRiderService } from './service.ts';

export function riderRoutes(deps: AppDeps): Router {
  const r = Router();
  const svc = createRiderService(deps);
  const riderOnly = [requireAuth(deps), requireRole('rider')];
  // Location pings have their own per-rider limits, which replace the general one (API §1.6).
  const pinging = [requireAuth(deps, { generalLimit: false }), requireRole('rider')];
  const riderId = (req: Parameters<typeof currentUser>[0]) => currentUser(req).id;

  r.get('/rider/shift', ...riderOnly, async (req, res) => {
    res.json(await svc.shiftState(riderId(req)));
  });

  r.post('/rider/shift/start', ...riderOnly, async (req, res) => {
    res.status(201).json(await svc.startShift(riderId(req), req.requestId));
  });

  r.post('/rider/shift/end', ...riderOnly, async (req, res) => {
    res.json(await svc.endShift(riderId(req), req.requestId));
  });

  r.post('/rider/location', ...pinging, rateLimit(deps, LIMITS.locationPerRider, riderId), async (req, res) => {
    await svc.ping(riderId(req), parseBody(LocationPing, req));
    res.status(204).end();
  });

  r.post(
    '/rider/locations/batch',
    ...pinging,
    rateLimit(deps, LIMITS.locationBatchPerRider, riderId),
    async (req, res) => {
      const { pings } = parseBody(LocationBatchRequest, req);
      res.json(await svc.pingBatch(riderId(req), pings));
    },
  );

  return r;
}
