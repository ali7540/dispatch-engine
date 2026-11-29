// Worker process: outbox relay + stream consumers. Graceful shutdown on SIGTERM/SIGINT (T11 AC5).
import { closeDeps, createRealDeps } from '../bootstrap.ts';
import { buildWorker } from '../worker.ts';

const deps = createRealDeps();
const worker = buildWorker(deps);

let stopping = false;
async function shutdown(signal: string) {
  if (stopping) return;
  stopping = true;
  deps.logger.info({ signal }, 'worker shutting down');
  const force = setTimeout(() => process.exit(1), 10_000);
  force.unref();
  await worker.stop(); // finish in-flight batches, stop polling
  await closeDeps(deps);
  process.exit(0);
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
