// API process: HTTP + Socket.IO + socket notifier, with graceful shutdown. Run with `make dev-api`.
import { createServer } from 'node:http';
import { buildApp } from '../app.ts';
import { closeDeps, createRealDeps } from '../bootstrap.ts';
import { redacted } from '../config/settings.ts';
import { createSocketServer } from '../realtime/gateway.ts';
import { createNotifier } from '../realtime/notifier.ts';

const deps = createRealDeps();
const server = createServer(buildApp(deps));
// Keep idle keep-alive connections longer than clients and load balancers do (Node's default is 5 s),
// otherwise a client may reuse a socket at the moment the server closes it ("fetch failed", ERRORS.md E009).
server.keepAliveTimeout = 65_000;
server.headersTimeout = 66_000;
const io = createSocketServer(server, deps);
const stopNotifier = createNotifier(io, deps).start();
server.listen(deps.settings.port, () => {
  deps.logger.info({ port: deps.settings.port, settings: redacted(deps.settings) }, 'api listening');
});

let shuttingDown = false;
async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  deps.logger.info({ signal }, 'api shutting down');
  const force = setTimeout(() => process.exit(1), 10_000);
  force.unref();
  await stopNotifier();
  io.close(); // also closes the HTTP server
  await closeDeps(deps);
  process.exit(0);
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
