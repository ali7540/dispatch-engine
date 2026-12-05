// Small circuit breaker (ML_PIPELINE §6): after FAILURES failures within WINDOW it opens for COOLDOWN; while
// open, calls skip the network and go straight to the fallback. After the cooldown one trial call is let
// through (half-open): success closes it, failure opens it again. Time comes from the injected clock.
import type { Clock } from '../../lib/clock.ts';

export interface BreakerOptions {
  failures: number;
  windowMs: number;
  cooldownMs: number;
}

/** ai-safety.md: open after 5 failures in 30 s, stay open 30 s. */
export const ML_BREAKER: BreakerOptions = { failures: 5, windowMs: 30_000, cooldownMs: 30_000 };

export type BreakerState = 'closed' | 'open' | 'half-open';

export class CircuitBreaker {
  private failureTimes: number[] = [];
  private openedAt: number | null = null;
  private trialInFlight = false;

  constructor(
    private readonly clock: Clock,
    private readonly opts: BreakerOptions = ML_BREAKER,
  ) {}

  state(): BreakerState {
    if (this.openedAt === null) return 'closed';
    return this.clock.now().getTime() - this.openedAt >= this.opts.cooldownMs ? 'half-open' : 'open';
  }

  /** May a call go out now? In half-open state only one trial at a time. */
  allow(): boolean {
    const s = this.state();
    if (s === 'closed') return true;
    if (s === 'open' || this.trialInFlight) return false;
    this.trialInFlight = true;
    return true;
  }

  success(): void {
    this.failureTimes = [];
    this.openedAt = null;
    this.trialInFlight = false;
  }

  failure(): void {
    const now = this.clock.now().getTime();
    this.trialInFlight = false;
    if (this.openedAt !== null) {
      this.openedAt = now; // failed trial: open again for a full cooldown
      return;
    }
    this.failureTimes = [...this.failureTimes.filter((t) => now - t < this.opts.windowMs), now];
    if (this.failureTimes.length >= this.opts.failures) this.openedAt = now;
  }
}
