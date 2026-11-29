// API process: HTTP server with graceful shutdown. Run with `make dev-api`.
import { buildApp } from '../app.ts';
import { closeDeps, createRealDeps } from '../bootstrap.ts';
import { redacted } from '../config/settings.ts';

const deps = createRealDeps();
const app = buildApp(deps);
const server = app.listen(deps.settings.port, () => {
  deps.logger.info({ port: deps.settings.port, settings: redacted(deps.settings) }, 'api listening');
});

let shuttingDown = false;
async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  deps.logger.info({ signal }, 'api shutting down');
  // Stop accepting new connections, let in-flight requests finish (max 10 s).
  const force = setTimeout(() => process.exit(1), 10_000);
  force.unref();
  server.close(async () => {
    await closeDeps(deps);
    process.exit(0);
  });
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
