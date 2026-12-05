// Liveness, readiness and Prometheus metrics — docs/API.md §2.
import { Router } from 'express';
import type { AppDeps } from '../../deps.ts';
import { AppError } from '../../lib/errors.ts';

export function healthRoutes(deps: AppDeps): Router {
  const r = Router();

  // Process is up (used by container orchestrators for restarts).
  r.get('/healthz', (_req, res) => {
    res.json({ status: 'ok' });
  });

  // Dependencies reachable (used to decide whether to send traffic).
  r.get('/readyz', async (_req, res) => {
    const [db, redis] = await Promise.all([
      deps.db.query('SELECT 1').then(
        () => 'ok',
        () => 'down',
      ),
      deps.redis.ping().then(
        (p) => (p === 'PONG' ? 'ok' : 'down'),
        () => 'down',
      ),
    ]);
    res.status(db === 'ok' && redis === 'ok' ? 200 : 503).json({ db, redis });
  });

  // Prometheus scrape endpoint. Open in dev/test, Bearer METRICS_TOKEN in production.
  r.get('/metrics', async (req, res) => {
    if (deps.settings.isProduction) {
      const token = req.header('authorization')?.replace(/^Bearer /, '');
      if (!token || token !== deps.settings.metricsToken)
        throw new AppError('UNAUTHENTICATED', 'Metrics token required');
    }
    res.setHeader('Content-Type', deps.metrics.registry.contentType);
    res.send(await deps.metrics.registry.metrics());
  });

  return r;
}
