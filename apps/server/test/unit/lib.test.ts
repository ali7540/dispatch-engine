// T02: ids, clock/rng determinism.
import { describe, expect, it } from 'vitest';
import { isUuid, uuidv7 } from '../../src/lib/ids.ts';
import { FixedClock, SeededRng } from '../../src/lib/clock.ts';

describe('uuidv7', () => {
  it('is a valid version-7 UUID', () => {
    const id = uuidv7();
    expect(isUuid(id)).toBe(true);
    expect(id[14]).toBe('7');
    expect(['8', '9', 'a', 'b']).toContain(id[19]);
  });
  it('sorts by creation time', () => {
    const a = uuidv7(1_700_000_000_000);
    const b = uuidv7(1_700_000_000_001);
    expect(a < b).toBe(true);
  });
  it('is deterministic with injected time and randomness', () => {
    const rnd = new Uint8Array(10).fill(7);
    expect(uuidv7(1_700_000_000_000, rnd)).toBe(uuidv7(1_700_000_000_000, rnd));
  });
});

describe('clock & rng', () => {
  it('FixedClock advances only when told', () => {
    const c = new FixedClock('2026-12-01T12:00:00Z');
    c.advance(20_000);
    expect(c.now().toISOString()).toBe('2026-12-01T12:00:20.000Z');
  });
  it('SeededRng gives the same sequence for the same seed', () => {
    const a = new SeededRng(42);
    const b = new SeededRng(42);
    const seqA = Array.from({ length: 5 }, () => a.next());
    expect(Array.from({ length: 5 }, () => b.next())).toEqual(seqA);
    expect(seqA.every((x) => x >= 0 && x < 1)).toBe(true);
    expect(new SeededRng(43).next()).not.toBe(seqA[0]);
  });
});
