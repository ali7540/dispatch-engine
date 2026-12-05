// T24: ETA-to-door used by the customer tracking page.
import { describe, expect, it } from 'vitest';
import { etaToDoorSec } from '../../src/modules/orders/tracking.ts';
import type { OrderRow } from '../../src/modules/orders/repo.ts';

const NOW = new Date('2026-12-01T09:00:00Z'); // 14:30 IST, off-peak (5.5 m/s)
const pickup = { lat: 12.97, lng: 77.6 };
const drop = { lat: 12.98, lng: 77.6 }; // ~1.1 km north
const base = {
  pickup,
  drop,
  foodReadyAt: null,
  readyAtEstimate: null,
  promisedAt: new Date(NOW.getTime() + 1500_000),
} as unknown as OrderRow;

describe('etaToDoorSec', () => {
  it('PICKED_UP: rider → drop only', () => {
    const eta = etaToDoorSec({ ...base, status: 'PICKED_UP' }, pickup, NOW)!;
    const viaPickup = etaToDoorSec({ ...base, status: 'ASSIGNED' }, pickup, NOW)!;
    expect(eta).toBe(viaPickup); // rider already at the restaurant, food ready: same remaining leg
    expect(eta).toBeGreaterThan(200);
  });

  it('ASSIGNED: waits for food that is not ready yet', () => {
    const ready = { ...base, status: 'ASSIGNED', readyAtEstimate: new Date(NOW.getTime() + 600_000) } as OrderRow;
    const eta = etaToDoorSec(ready, pickup, NOW)!;
    expect(eta).toBeGreaterThanOrEqual(600);
  });

  it('no live rider: falls back to the promise; null when finished', () => {
    expect(etaToDoorSec({ ...base, status: 'ACCEPTED' }, null, NOW)).toBe(1500);
    expect(etaToDoorSec({ ...base, status: 'DELIVERED' }, pickup, NOW)).toBeNull();
  });
});
