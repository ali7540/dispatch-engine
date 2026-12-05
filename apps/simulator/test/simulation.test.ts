// T19: the offline engine is deterministic by seed, keeps the invariants, and behaves sensibly.
import { describe, expect, it } from 'vitest';
import { runSimulation } from '../src/offline/simulation.ts';
import { SCENARIOS } from '../src/world/scenarios.ts';

const tiny = SCENARIOS.tiny!;

describe('offline simulation (tiny scenario)', () => {
  it('same seed ⇒ identical metrics; different seed ⇒ different', () => {
    const a = runSimulation({ scenario: tiny, strategy: 'SMART', seed: 3 });
    const b = runSimulation({ scenario: tiny, strategy: 'SMART', seed: 3 });
    const c = runSimulation({ scenario: tiny, strategy: 'SMART', seed: 4 });
    expect(a.metrics).toEqual(b.metrics);
    expect(a.events).toBe(b.events);
    expect(c.metrics).not.toEqual(a.metrics);
  });

  it('invariant: no rider double-booked, nothing picked up before it is ready (INV-2, INV-7)', () => {
    for (const strategy of ['NEAREST', 'SMART'] as const)
      for (const seed of [1, 2, 3]) {
        const r = runSimulation({ scenario: tiny, strategy, seed, batching: true });
        expect(r.invariantViolations).toEqual([]);
      }
  });

  it('both strategies see exactly the same demand (paired comparison)', () => {
    const n = runSimulation({ scenario: tiny, strategy: 'NEAREST', seed: 5 });
    const s = runSimulation({ scenario: tiny, strategy: 'SMART', seed: 5 });
    expect(s.metrics.ordersMeasured).toBe(n.metrics.ordersMeasured);
  });

  it('delivers almost everything and produces sane numbers', () => {
    const m = runSimulation({ scenario: tiny, strategy: 'SMART', seed: 1 }).metrics;
    expect(m.ordersMeasured).toBeGreaterThan(30);
    expect(m.delivered / m.ordersMeasured).toBeGreaterThan(0.85);
    expect(m.deliveryP50Min).toBeGreaterThan(15);
    expect(m.deliveryP50Min).toBeLessThan(70);
    expect(m.offerAcceptance).toBeGreaterThan(0.3);
    expect(m.offerAcceptance).toBeLessThanOrEqual(1);
    expect(m.utilizationPct).toBeGreaterThan(0);
    expect(m.utilizationPct).toBeLessThan(100);
  });

  it('SMART (just-in-time dispatch) cuts rider waiting at the restaurant vs NEAREST', () => {
    const n = runSimulation({ scenario: tiny, strategy: 'NEAREST', seed: 2 }).metrics;
    const s = runSimulation({ scenario: tiny, strategy: 'SMART', seed: 2 }).metrics;
    expect(s.avgRiderWaitSec).toBeLessThan(n.avgRiderWaitSec);
  });

  it('batching only happens when enabled', () => {
    expect(runSimulation({ scenario: tiny, strategy: 'SMART', seed: 1 }).metrics.batchedPct).toBe(0);
  });
});
