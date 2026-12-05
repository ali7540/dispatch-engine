// Builds the Express app from injected dependencies. No listen() here (entrypoints/api.ts does that),
// so tests can mount it with Supertest.
import express, { type Express } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import type { AppDeps } from './deps.ts';
import { errorHandler, httpMetrics, notFoundHandler, requestContext } from './lib/middleware.ts';
import { healthRoutes } from './modules/health/routes.ts';
import { authRoutes } from './modules/auth/routes.ts';
import { restaurantRoutes } from './modules/restaurants/routes.ts';
import { orderRoutes } from './modules/orders/routes.ts';
import { riderRoutes } from './modules/riders/routes.ts';
import { dispatchRoutes } from './modules/dispatch/routes.ts';
import { opsRoutes } from './modules/ops/routes.ts';
import { analyticsRoutes } from './modules/analytics/routes.ts';
import { copilotRoutes } from './modules/copilot/routes.ts';
import { deliveryRoutes } from './modules/delivery/routes.ts';
import { devRoutes, devRoutesEnabled } from './modules/dev/routes.ts';
import { engineFor } from './bootstrap.ts';

export function buildApp(deps: AppDeps): Express {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', deps.settings.trustProxy);

  app.use(requestContext(deps.logger));
  app.use(httpMetrics(deps.metrics));
  app.use(helmet());
  app.use(cors({ origin: deps.settings.corsOrigins, credentials: true }));
  app.use(cookieParser());

  // Health endpoints live at the root (not under /api/v1) for load balancers.
  app.use(healthRoutes(deps));

  const api = express.Router();
  // Location batches are bigger than normal requests (security.md → Input & output).
  api.use('/rider/locations/batch', express.json({ limit: '256kb' }));
  api.use(express.json({ limit: '64kb' }));
  api.use(authRoutes(deps));
  api.use(restaurantRoutes(deps));
  api.use(orderRoutes(deps));
  api.use(riderRoutes(deps));
  const engine = engineFor(deps);
  api.use(dispatchRoutes(deps, engine));
  api.use(opsRoutes(deps, engine));
  api.use(analyticsRoutes(deps));
  api.use(copilotRoutes(deps));
  api.use(deliveryRoutes(deps));
  if (devRoutesEnabled(deps)) api.use(devRoutes(deps));
  app.use('/api/v1', api);

  app.use(notFoundHandler);
  app.use(errorHandler());
  return app;
}
