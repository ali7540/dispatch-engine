// Interface between the order lifecycle and the dispatch engine.
// Phase 1 ships a no-op; Phase 2 (T15) replaces it with a BullMQ-backed implementation.

export interface DispatchScheduler {
  /** Called after an order becomes ACCEPTED or its ready time changes. */
  schedule(input: { orderId: string; version: number; dispatchAt: Date }): Promise<void>;
  /** Called when an order is cancelled before dispatch. */
  cancel(orderId: string): Promise<void>;
}

/** Records calls so tests can assert on them; does nothing else. */
export class RecordingDispatchScheduler implements DispatchScheduler {
  readonly scheduled: { orderId: string; version: number; dispatchAt: Date }[] = [];
  readonly cancelled: string[] = [];
  async schedule(input: { orderId: string; version: number; dispatchAt: Date }): Promise<void> {
    this.scheduled.push(input);
  }
  async cancel(orderId: string): Promise<void> {
    this.cancelled.push(orderId);
  }
}

export const noopDispatchScheduler: DispatchScheduler = {
  async schedule() {},
  async cancel() {},
};
