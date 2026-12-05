// Small statistics helpers for simulator reports (pure, deterministic with a seeded RNG).
import { SeededRng } from '../../../server/src/lib/clock.ts';

export const mean = (xs: readonly number[]): number => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);

/** Linear-interpolated percentile, p in [0, 100]. */
export function percentile(xs: readonly number[], p: number): number {
  if (xs.length === 0) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const idx = (p / 100) * (s.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  return s[lo]! + (s[hi]! - s[lo]!) * (idx - lo);
}

/** 95% bootstrap confidence interval of the mean (percentile method). */
export function bootstrapCI(xs: readonly number[], iterations = 2000, seed = 1): [number, number] {
  if (xs.length === 0) return [NaN, NaN];
  const rng = new SeededRng(seed);
  const means: number[] = [];
  for (let i = 0; i < iterations; i++) {
    let sum = 0;
    for (let j = 0; j < xs.length; j++) sum += xs[Math.floor(rng.next() * xs.length)]!;
    means.push(sum / xs.length);
  }
  return [percentile(means, 2.5), percentile(means, 97.5)];
}
