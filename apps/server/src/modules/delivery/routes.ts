// Rider task endpoints — docs/API.md §5 (arrived/picked-up/delivered) and §6 (tasks, earnings).
import { Router } from 'express';
import { EarningsQuery, IdParam } from '@de/shared';
import type { AppDeps } from '../../deps.ts';
import { parseParams, parseQuery } from '../../lib/http.ts';
import { currentUser, requireAuth, requireRole } from '../auth/middleware.ts';
import { presentOrder } from '../orders/presenter.ts';
import { createDeliveryService } from './service.ts';

export function deliveryRoutes(deps: AppDeps): Router {
  const r = Router();
  const svc = createDeliveryService(deps);
  const riderOnly = [requireAuth(deps), requireRole('rider')];

  const step = (path: string, action: 'arrivedPickup' | 'pickedUp' | 'delivered') =>
    r.post(`/orders/:id/${path}`, ...riderOnly, async (req, res) => {
      const order = await svc.act(currentUser(req).id, parseParams(IdParam, req).id, action, req.requestId);
      res.json(presentOrder(order, 'rider'));
    });
  step('arrived-pickup', 'arrivedPickup');
  step('picked-up', 'pickedUp');
  step('delivered', 'delivered');

  r.get('/rider/tasks', ...riderOnly, async (req, res) => {
    res.json({ items: await svc.tasks(currentUser(req).id) });
  });

  r.get('/rider/earnings', ...riderOnly, async (req, res) => {
    const { date } = parseQuery(EarningsQuery, req);
    res.json(await svc.earnings(currentUser(req).id, date));
  });

  return r;
}
