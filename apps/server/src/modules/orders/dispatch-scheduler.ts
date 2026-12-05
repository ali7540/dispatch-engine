// Interface between the order lifecycle and the dispatch engine.
// Real implementation: modules/dispatch/scheduler.ts (Redis delayed jobs, ADR-0013).
// Order tests use RecordingDispatchScheduler to assert what was scheduled.

export interface DispatchScheduler {
  /** Called after an order becomes ACCEPTED or its ready time changes. */
  schedule(input: { orderId: string; version: number; dispatchAt: Date }): Promise<void>;
  /** Called when an order is cancelled/rejected: stop timers, withdraw offers, free the assigned rider (if any). */
  cancel(orderId: string, assignedRiderId?: string | null): Promise<void>;
}

/** Records calls so tests can assert on them; does nothing else. */
export class RecordingDispatchScheduler implements DispatchScheduler {
  readonly scheduled: { orderId: string; version: number; dispatchAt: Date }[] = [];
  readonly cancelled: string[] = [];
  async schedule(input: { orderId: string; version: number; dispatchAt: Date }): Promise<void> {
    this.scheduled.push(input);
  }
  async cancel(orderId: string, _assignedRiderId?: string | null): Promise<void> {
    this.cancelled.push(orderId);
  }
}

export const noopDispatchScheduler: DispatchScheduler = {
  async schedule() {},
  async cancel() {},
};
