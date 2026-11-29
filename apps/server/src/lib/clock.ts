// Injectable time and randomness. Business code never calls Date.now()/Math.random() directly,
// so tests can freeze time and simulations are reproducible (coding-style.md).

export interface Clock {
  now(): Date;
}

export const systemClock: Clock = { now: () => new Date() };

/** A clock you control in tests: `clock.advance(20_000)` moves time forward 20 s. */
export class FixedClock implements Clock {
  private ms: number;
  constructor(start: string | Date | number) {
    this.ms = new Date(start).getTime();
  }
  now(): Date {
    return new Date(this.ms);
  }
  advance(ms: number): void {
    this.ms += ms;
  }
  set(to: string | Date | number): void {
    this.ms = new Date(to).getTime();
  }
}

export interface Rng {
  /** Uniform float in [0, 1). */
  next(): number;
}

export const systemRng: Rng = { next: () => Math.random() };

/** Deterministic PRNG (mulberry32). Same seed → same sequence. */
export class SeededRng implements Rng {
  private state: number;
  constructor(seed: number) {
    this.state = seed >>> 0;
  }
  next(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = this.state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  int(minInclusive: number, maxInclusive: number): number {
    return minInclusive + Math.floor(this.next() * (maxInclusive - minInclusive + 1));
  }
  pick<T>(items: readonly T[]): T {
    if (items.length === 0) throw new Error('pick() from empty array');
    return items[Math.floor(this.next() * items.length)]!;
  }
}
