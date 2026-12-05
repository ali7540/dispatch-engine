// Rider offer endpoints + ops retry — docs/API.md §6 (offers) and §7 (retry-dispatch).
import { Router } from 'express';
import { DeclineOfferRequest, IdParam, RetryDispatchRequest } from '@de/shared';
import type { AppDeps } from '../../deps.ts';
import { parseBody, parseParams } from '../../lib/http.ts';
import { withIdempotency } from '../../lib/idempotency.ts';
import { rateLimit } from '../../lib/rate-limit.ts';
import { currentUser, requireAuth, requireRole } from '../auth/middleware.ts';
import type { DispatchEngine } from './engine.ts';
import { offerView } from './offer-view.ts';
import * as repo from './repo.ts';

const OFFER_ACTIONS = { bucket: 'offer-actions', limit: 30, windowSec: 60 };

export function dispatchRoutes(deps: AppDeps, engine: DispatchEngine): Router {
  const r = Router();
  const auth = requireAuth(deps);
  const riderOnly = [auth, requireRole('rider'), rateLimit(deps, OFFER_ACTIONS, (req) => currentUser(req).id)];

  r.get('/rider/offers/current', auth, requireRole('rider'), async (req, res) => {
    const offer = await repo.pendingOfferForRider(deps.db, currentUser(req).id);
    res.json(offer && offer.expiresAt > deps.clock.now() ? await offerView(deps.db, deps.redis, offer) : null);
  });

  r.post('/rider/offers/:id/accept', ...riderOnly, async (req, res) => {
    const user = currentUser(req);
    const { id } = parseParams(IdParam, req);
    await withIdempotency(deps, req, res, user.id, async () => ({
      status: 200,
      body: await engine.accept(user.id, id, req.requestId),
    }));
  });

  r.post('/rider/offers/:id/decline', ...riderOnly, async (req, res) => {
    const { reason } = parseBody(DeclineOfferRequest, req);
    await engine.decline(currentUser(req).id, parseParams(IdParam, req).id, reason);
    res.status(204).end();
  });

  r.post('/ops/orders/:id/retry-dispatch', auth, requireRole('ops'), async (req, res) => {
    const { reason } = parseBody(RetryDispatchRequest, req);
    await engine.retryByOps(parseParams(IdParam, req).id, currentUser(req).id, reason, req.requestId);
    res.status(202).json({ status: 'DISPATCHING' });
  });

  return r;
}
