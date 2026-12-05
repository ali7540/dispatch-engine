// /dev/sim/* (API.md §9). The router is only created when SIM_ENABLED=true and NODE_ENV≠production
// (settings refuses SIM_ENABLED in production too), and every route requires the ops role.
import { Router } from 'express';
import { z } from 'zod';
import type { AppDeps } from '../../deps.ts';
import { parseBody, parseParams } from '../../lib/http.ts';
import { requireAuth, requireRole } from '../auth/middleware.ts';
import { createDevService } from './service.ts';

const TokensRequest = z.strictObject({
  role: z.enum(['rider', 'restaurant', 'customer']).default('rider'),
  count: z.number().int().min(1).max(20_000),
});
const StartRunRequest = z.strictObject({
  scenario: z.string().min(1).max(50),
  seed: z.number().int(),
  config: z.record(z.string(), z.unknown()).default({}),
});
const FinishRunRequest = z.strictObject({ metrics: z.record(z.string(), z.unknown()).default({}) });
const RunId = z.object({ id: z.uuid() });

export const devRoutesEnabled = (deps: AppDeps): boolean =>
  deps.settings.simEnabled && deps.settings.nodeEnv !== 'production';

export function devRoutes(deps: AppDeps): Router {
  const r = Router();
  const svc = createDevService(deps);
  r.use('/dev', requireAuth(deps), requireRole('ops'));

  r.post('/dev/sim/tokens', async (req, res) => {
    const { role, count } = parseBody(TokensRequest, req);
    res.json(await svc.tokens(role, count));
  });
  // Spec name kept as an alias for rider tokens.
  r.post('/dev/sim/rider-tokens', async (req, res) => {
    const { count } = parseBody(TokensRequest, req);
    res.json(await svc.tokens('rider', count));
  });
  r.post('/dev/sim/reset', async (_req, res) => {
    res.json(await svc.reset());
  });
  r.post('/dev/sim/runs', async (req, res) => {
    res.status(201).json(await svc.startRun(parseBody(StartRunRequest, req)));
  });
  r.post('/dev/sim/runs/:id/finish', async (req, res) => {
    const { id } = parseParams(RunId, req);
    res.json(await svc.finishRun(id, parseBody(FinishRunRequest, req).metrics));
  });
  return r;
}
