// T19/T20: the in-memory grid behaves like a brute-force radius search; stats helpers are correct.
import { describe, expect, it } from 'vitest';
import { haversineM } from '../../server/src/domain/geo.ts';
import { SeededRng } from '../../server/src/lib/clock.ts';
import { EventQueue } from '../src/offline/event-queue.ts';
import { GridIndex } from '../src/offline/grid-index.ts';
import { bootstrapCI, mean, percentile } from '../src/report/stats.ts';

describe('GridIndex', () => {
  it('matches a brute-force haversine search for 300 random queries', () => {
    const rng = new SeededRng(42);
    const grid = new GridIndex();
    const pts = new Map<string, { lat: number; lng: number }>();
    for (let i = 0; i < 2000; i++) {
      const p = { lat: 12.85 + rng.next() * 0.25, lng: 77.45 + rng.next() * 0.3 };
      pts.set(`r${i}`, p);
      grid.upsert(`r${i}`, p);
    }
    for (let q = 0; q < 300; q++) {
      const c = { lat: 12.85 + rng.next() * 0.25, lng: 77.45 + rng.next() * 0.3 };
      const radius = [2000, 4000, 7000][q % 3]!;
      const brute = [...pts.entries()]
        .map(([id, p]) => ({ id, d: haversineM(c, p) }))
        .filter((h) => h.d <= radius)
        .sort((a, b) => a.d - b.d || (a.id < b.id ? -1 : 1))
        .map((h) => h.id);
      expect(grid.search(c, radius)).toEqual(brute);
      expect(grid.search(c, radius, 5)).toEqual(brute.slice(0, 5));
    }
  });

  it('moves riders between cells and forgets removed ones', () => {
    const g = new GridIndex();
    g.upsert('a', { lat: 12.97, lng: 77.59 });
    g.upsert('a', { lat: 13.05, lng: 77.7 });
    expect(g.search({ lat: 12.97, lng: 77.59 }, 1000)).toEqual([]);
    expect(g.search({ lat: 13.05, lng: 77.7 }, 10)).toEqual(['a']);
    g.remove('a');
    expect(g.search({ lat: 13.05, lng: 77.7 }, 10)).toEqual([]);
    expect(g.position('a')).toBeUndefined();
  });
});

describe('EventQueue', () => {
  it('pops by time, then by insertion order', () => {
    const q = new EventQueue<{ t: number; name: string }>();
    for (const [t, name] of [
      [5, 'c'],
      [1, 'a'],
      [5, 'd'],
      [3, 'b'],
      [1, 'a2'],
    ] as const)
      q.push({ t, name });
    const out: string[] = [];
    while (q.size) out.push(q.pop()!.name);
    expect(out).toEqual(['a', 'a2', 'b', 'c', 'd']);
  });
});

describe('stats', () => {
  it('mean and linear percentile', () => {
    expect(mean([1, 2, 3, 4])).toBe(2.5);
    expect(percentile([1, 2, 3, 4, 5], 50)).toBe(3);
    expect(percentile([1, 2, 3, 4], 90)).toBeCloseTo(3.7, 5);
    expect(Number.isNaN(percentile([], 50))).toBe(true);
  });

  it('bootstrap CI contains the mean, is deterministic by seed, and narrows with more data', () => {
    const rng = new SeededRng(7);
    const small = Array.from({ length: 20 }, () => rng.next() * 10);
    const big = Array.from({ length: 2000 }, () => rng.next() * 10);
    const [lo, hi] = bootstrapCI(small, 2000, 1);
    expect(lo).toBeLessThan(mean(small));
    expect(hi).toBeGreaterThan(mean(small));
    expect(bootstrapCI(small, 2000, 1)).toEqual([lo, hi]);
    const [blo, bhi] = bootstrapCI(big, 500, 1);
    expect(bhi - blo).toBeLessThan(hi - lo);
  });

  it('a constant sample has a zero-width interval', () => {
    expect(bootstrapCI([4, 4, 4], 100, 1)).toEqual([4, 4]);
  });
});
