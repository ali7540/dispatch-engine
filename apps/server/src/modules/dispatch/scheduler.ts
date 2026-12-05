// Real DispatchScheduler: accepted orders get a delayed "dispatch-trigger" job at dispatch_at;
// cancellations stop timers and withdraw offers through the engine.
import type { DispatchScheduler } from '../orders/dispatch-scheduler.ts';
import { jobIds, type JobScheduler } from '../../jobs/scheduler.ts';
import type { DispatchEngine } from './engine.ts';

export function createDispatchScheduler(jobs: JobScheduler, engine: () => DispatchEngine): DispatchScheduler {
  return {
    async schedule({ orderId, version, dispatchAt }) {
      // Same job id for the same order: a prep-time change simply moves the run time.
      await jobs.schedule('dispatch-trigger', jobIds.dispatchTrigger(orderId), dispatchAt, { orderId, version });
    },
    async cancel(orderId, assignedRiderId) {
      await engine().onOrderClosed(orderId, assignedRiderId ?? null);
    },
  };
}
