// T04: the demo city generator is deterministic and has the documented shape.
import { describe, expect, it } from 'vitest';
import { BLR_BBOX, buildWorld } from '../../src/db/seed/world.ts';
import { inBBox } from '../../src/domain/geo.ts';

describe('seed world', () => {
  const w = buildWorld({ seed: 1 });

  it('has 12 zones, 300 restaurants, 2000 riders and demo accounts', () => {
    expect(w.zones).toHaveLength(12);
    expect(w.restaurants).toHaveLength(300);
    expect(w.riders).toHaveLength(2000);
    const emails = new Set(w.users.map((u) => u.email));
    for (const e of ['customer1@demo.local', 'restaurant1@demo.local', 'rider1@demo.local', 'ops1@demo.local']) {
      expect(emails.has(e), e).toBe(true);
    }
  });

  it('is identical for the same seed and different for another seed', () => {
    expect(JSON.stringify(buildWorld({ seed: 1 }))).toBe(JSON.stringify(w));
    expect(JSON.stringify(buildWorld({ seed: 2 }).restaurants[0])).not.toBe(JSON.stringify(w.restaurants[0]));
  });

  it('ids and emails are unique', () => {
    const ids = [
      ...w.users.map((u) => u.id),
      ...w.restaurants.map((r) => r.id),
      ...w.menuItems.map((m) => m.id),
      ...w.zones.map((z) => z.id),
    ];
    expect(new Set(ids).size).toBe(ids.length);
    expect(new Set(w.users.map((u) => u.email)).size).toBe(w.users.length);
  });

  it('every restaurant is inside the city and its zone, with a valid prep time', () => {
    for (const r of w.restaurants) {
      expect(inBBox(r.location, BLR_BBOX)).toBe(true);
      const z = w.zones.find((zz) => zz.id === r.zoneId)!;
      const [sw, , ne] = [z.ring[0]!, z.ring[1]!, z.ring[2]!];
      expect(
        r.location.lat >= sw.lat && r.location.lat <= ne.lat && r.location.lng >= sw.lng && r.location.lng <= ne.lng,
      ).toBe(true);
      expect(r.prepSec >= 300 && r.prepSec <= 3600).toBe(true);
    }
  });

  it('menu prices are positive integers in paise', () => {
    expect(w.menuItems.every((m) => Number.isInteger(m.pricePaise) && m.pricePaise > 0)).toBe(true);
  });
});
