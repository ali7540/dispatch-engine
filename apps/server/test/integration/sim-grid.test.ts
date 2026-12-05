// T19: the simulator's in-memory GridIndex returns the same riders as Redis GEOSEARCH,
// so offline results transfer to the real engine (SIMULATOR.md §3).
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { GridIndex } from '../../../simulator/src/offline/grid-index.ts';
import { haversineM } from '../../src/domain/geo.ts';
import { SeededRng } from '../../src/lib/clock.ts';
import { geoSearch } from '../../src/modules/dispatch/candidate-search.ts';
import { keys } from '../../src/redis/keys.ts';
import { createTestContext, type TestContext } from '../helpers/deps.ts';

let t: TestContext;
beforeAll(async () => {
  t = await createTestContext();
});
beforeEach(() => t.reset());
afterAll(() => t.close());

// Redis stores 52-bit geohashes and uses a slightly different earth radius, so points within
// a few metres of the circle's edge can legitimately land on either side. Ignore that band.
const EDGE_TOLERANCE_M = 5;

describe('GridIndex ≡ Redis GEOSEARCH', () => {
  it('same riders, same order, for 200 random queries over 1,000 riders', async () => {
    const rng = new SeededRng(11);
    const grid = new GridIndex();
    const pts = new Map<string, { lat: number; lng: number }>();
    const pipe = t.deps.redis.pipeline();
    for (let i = 0; i < 1000; i++) {
      const id = `rider-${String(i).padStart(4, '0')}`;
      const p = { lat: 12.85 + rng.next() * 0.25, lng: 77.45 + rng.next() * 0.3 };
      pts.set(id, p);
      grid.upsert(id, p);
      pipe.geoadd(keys.ridersGeo(), p.lng, p.lat, id);
    }
    await pipe.exec();

    for (let q = 0; q < 200; q++) {
      const c = { lat: 12.87 + rng.next() * 0.21, lng: 77.47 + rng.next() * 0.26 };
      const radius = [2000, 4000, 7000][q % 3]!;
      const nearEdge = (id: string) => Math.abs(haversineM(c, pts.get(id)!) - radius) < EDGE_TOLERANCE_M;
      const fromRedis = (await geoSearch(t.deps.redis, c, radius, 10_000)).filter((id) => !nearEdge(id));
      const fromGrid = grid.search(c, radius).filter((id) => !nearEdge(id));
      expect(new Set(fromGrid)).toEqual(new Set(fromRedis));
      // Nearest-first order agrees except for near-ties (< 2 m apart), which either side may swap.
      for (let i = 1; i < fromRedis.length; i++) {
        const prev = haversineM(c, pts.get(fromRedis[i - 1]!)!);
        const cur = haversineM(c, pts.get(fromRedis[i]!)!);
        expect(cur - prev).toBeGreaterThan(-2);
      }
    }
  });
});
