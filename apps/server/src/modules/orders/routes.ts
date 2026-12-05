// Order endpoints — docs/API.md §5 (rider task actions arrive in Phase 2).
import { Router } from 'express';
import {
  AcceptOrderRequest,
  CancelOrderRequest,
  CreateOrderRequest,
  IdParam,
  ListOrdersQuery,
  PrepTimeRequest,
  RejectOrderRequest,
} from '@de/shared';
import type { AppDeps } from '../../deps.ts';
import { parseBody, parseParams, parseQuery } from '../../lib/http.ts';
import { withIdempotency } from '../../lib/idempotency.ts';
import { LIMITS, rateLimit } from '../../lib/rate-limit.ts';
import { currentUser, requireAuth, requireRole } from '../auth/middleware.ts';
import { presentOrder } from './presenter.ts';
import { createOrderService } from './service.ts';
import { buildTracking } from './tracking.ts';

export function orderRoutes(deps: AppDeps): Router {
  const r = Router();
  const svc = createOrderService(deps);
  const auth = requireAuth(deps);

  r.post(
    '/orders',
    auth,
    requireRole('customer'),
    rateLimit(deps, LIMITS.orderCreatePerCustomer, (req) => currentUser(req).id),
    async (req, res) => {
      const user = currentUser(req);
      const body = parseBody(CreateOrderRequest, req);
      await withIdempotency(deps, req, res, user.id, async () => {
        const order = await svc.place(user.id, body, req.requestId);
        return { status: 201, body: presentOrder(order, 'customer') };
      });
    },
  );

  r.get('/orders', auth, requireRole('customer'), async (req, res) => {
    const user = currentUser(req);
    const page = await svc.listMine(user, parseQuery(ListOrdersQuery, req));
    res.json({ items: page.items.map((o) => presentOrder(o, user.role)), nextCursor: page.nextCursor });
  });

  r.get('/restaurant/me/orders', auth, requireRole('restaurant'), async (req, res) => {
    const user = currentUser(req);
    const page = await svc.listMine(user, parseQuery(ListOrdersQuery, req));
    res.json({ items: page.items.map((o) => presentOrder(o, 'restaurant')), nextCursor: page.nextCursor });
  });

  r.get('/orders/:id', auth, async (req, res) => {
    const user = currentUser(req);
    res.json(presentOrder(await svc.load(parseParams(IdParam, req).id, user), user.role));
  });

  r.get('/orders/:id/tracking', auth, requireRole('customer', 'ops'), async (req, res) => {
    res.json(await buildTracking(deps, await svc.load(parseParams(IdParam, req).id, currentUser(req))));
  });

  r.post('/orders/:id/cancel', auth, requireRole('customer', 'restaurant', 'ops'), async (req, res) => {
    const user = currentUser(req);
    const { reason } = parseBody(CancelOrderRequest, req);
    res.json(presentOrder(await svc.cancel(user, parseParams(IdParam, req).id, reason, req.requestId), user.role));
  });

  r.post('/orders/:id/accept', auth, requireRole('restaurant'), async (req, res) => {
    const { prepSec } = parseBody(AcceptOrderRequest, req);
    res.json(
      presentOrder(
        await svc.accept(currentUser(req), parseParams(IdParam, req).id, prepSec, req.requestId),
        'restaurant',
      ),
    );
  });

  r.post('/orders/:id/reject', auth, requireRole('restaurant'), async (req, res) => {
    const { reason, note } = parseBody(RejectOrderRequest, req);
    res.json(
      presentOrder(
        await svc.reject(currentUser(req), parseParams(IdParam, req).id, reason, note, req.requestId),
        'restaurant',
      ),
    );
  });

  r.patch('/orders/:id/prep-time', auth, requireRole('restaurant'), async (req, res) => {
    const { prepSec } = parseBody(PrepTimeRequest, req);
    res.json(
      presentOrder(
        await svc.changePrepTime(currentUser(req), parseParams(IdParam, req).id, prepSec, req.requestId),
        'restaurant',
      ),
    );
  });

  r.post('/orders/:id/ready', auth, requireRole('restaurant'), async (req, res) => {
    res.json(
      presentOrder(await svc.markReady(currentUser(req), parseParams(IdParam, req).id, req.requestId), 'restaurant'),
    );
  });

  return r;
}
