// Restaurant & menu endpoints — docs/API.md §4.
import { Router } from 'express';
import { IdParam, NearbyRestaurantsQuery, UpdateMenuItemRequest, UpdateRestaurantRequest, Uuid } from '@de/shared';
import { z } from 'zod';
import type { AppDeps } from '../../deps.ts';
import { parseBody, parseParams, parseQuery } from '../../lib/http.ts';
import { currentUser, requireAuth, requireRole } from '../auth/middleware.ts';
import { createRestaurantService } from './service.ts';

export function restaurantRoutes(deps: AppDeps): Router {
  const r = Router();
  const svc = createRestaurantService(deps);
  const auth = requireAuth(deps);

  r.get('/restaurants', auth, requireRole('customer', 'ops'), async (req, res) => {
    res.json(await svc.nearby(parseQuery(NearbyRestaurantsQuery, req)));
  });

  r.get('/restaurants/:id', auth, requireRole('customer', 'ops'), async (req, res) => {
    res.json(await svc.detail(parseParams(IdParam, req).id));
  });

  r.get('/restaurant/me', auth, requireRole('restaurant'), async (req, res) => {
    res.json(await svc.mine(currentUser(req).id));
  });

  r.patch('/restaurant/me', auth, requireRole('restaurant'), async (req, res) => {
    res.json(await svc.updateMine(currentUser(req).id, parseBody(UpdateRestaurantRequest, req)));
  });

  r.patch('/restaurant/me/menu-items/:itemId', auth, requireRole('restaurant'), async (req, res) => {
    const { itemId } = parseParams(z.strictObject({ itemId: Uuid }), req);
    res.json(await svc.updateMenuItem(currentUser(req).id, itemId, parseBody(UpdateMenuItemRequest, req)));
  });

  return r;
}
