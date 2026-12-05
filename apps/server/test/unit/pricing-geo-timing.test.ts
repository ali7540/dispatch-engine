// T08/T10: pricing (INV-8), geo helpers and dispatch timing with hand-computed fixtures.
import { describe, expect, it } from 'vitest';
import { DETOUR_FACTOR, haversineM, inBBox, withinRadius } from '../../src/domain/geo.ts';
import { DELIVERY_CAP_PAISE, deliveryFeePaise, itemsTotalPaise, riderPayoutPaise } from '../../src/domain/pricing.ts';
import { computeDispatchAt, computePromisedAt, readyAtEstimate } from '../../src/domain/dispatch-timing.ts';
import { istHourOf, speedFor } from '../../src/domain/dispatch/estimates.ts';

const R = 6_371_000;
/** A point `metres` due north of `p` (exact on a sphere: distance = R × Δlat in radians). */
const north = (p: { lat: number; lng: number }, metres: number) => ({
  lat: p.lat + (metres / R) * (180 / Math.PI),
  lng: p.lng,
});
const MG_ROAD = { lat: 12.9756, lng: 77.6066 };

describe('geo', () => {
  it('haversine of a due-north offset equals the offset', () => {
    expect(haversineM(MG_ROAD, north(MG_ROAD, 1000))).toBeCloseTo(1000, 6);
    expect(haversineM(MG_ROAD, MG_ROAD)).toBe(0);
  });
  it('bbox and radius checks', () => {
    const blr = { minLng: 77.45, minLat: 12.85, maxLng: 77.75, maxLat: 13.1 };
    expect(inBBox(MG_ROAD, blr)).toBe(true);
    expect(inBBox({ lat: 19.07, lng: 72.87 }, blr)).toBe(false); // Mumbai
    expect(withinRadius(north(MG_ROAD, 149), MG_ROAD, 150)).toBe(true);
    expect(withinRadius(north(MG_ROAD, 151), MG_ROAD, 150)).toBe(false);
  });
});

describe('invariant: INV-8 pricing is integer paise computed on the server', () => {
  it('items total', () => {
    expect(
      itemsTotalPaise([
        { unitPricePaise: 24900, quantity: 2 },
        { unitPricePaise: 5000, quantity: 1 },
      ]),
    ).toBe(54800);
  });
  it('delivery fee: base within 2 road-km', () => {
    expect(deliveryFeePaise(MG_ROAD, north(MG_ROAD, 1000))).toBe(2500); // 1.35 road-km
  });
  it('delivery fee: 5 road-km → 2500 + 3 × 800 = 4900', () => {
    expect(deliveryFeePaise(MG_ROAD, north(MG_ROAD, 5000 / DETOUR_FACTOR))).toBe(4900);
  });
  it('delivery fee is capped', () => {
    expect(deliveryFeePaise(MG_ROAD, north(MG_ROAD, 20_000))).toBe(DELIVERY_CAP_PAISE);
  });
  it('rider payout: 2000 + 600 × (1.5 + 3.5) = 5000; batch adds 1000', () => {
    expect(riderPayoutPaise(1.5, 3.5)).toBe(5000);
    expect(riderPayoutPaise(1.5, 3.5, true)).toBe(6000);
    expect(Number.isInteger(riderPayoutPaise(0.333, 1.777))).toBe(true);
  });
});

describe('dispatch timing (DISPATCH_ENGINE §3)', () => {
  const acceptedAt = new Date('2026-12-01T12:00:00Z');
  it('SMART: ready 12:20, eta 600 s, buffer 120 s → dispatch at 12:08:00', () => {
    const at = computeDispatchAt({ now: acceptedAt, acceptedAt, prepSec: 1200, strategy: 'SMART' });
    expect(at.toISOString()).toBe('2026-12-01T12:08:00.000Z');
  });
  it('SMART never schedules in the past', () => {
    const at = computeDispatchAt({ now: acceptedAt, acceptedAt, prepSec: 300, strategy: 'SMART' });
    expect(at.toISOString()).toBe(acceptedAt.toISOString());
  });
  it('NEAREST dispatches immediately', () => {
    const at = computeDispatchAt({ now: acceptedAt, acceptedAt, prepSec: 1200, strategy: 'NEAREST' });
    expect(at.getTime()).toBe(acceptedAt.getTime());
  });
  it('promised = ready + drop travel (1.35 road factor at 5.5 m/s) + 300 s', () => {
    const readyAt = readyAtEstimate(acceptedAt, 1200);
    const drop = north(MG_ROAD, 5500 / DETOUR_FACTOR); // exactly 1000 s of travel
    expect(computePromisedAt(readyAt, MG_ROAD, drop).toISOString()).toBe('2026-12-01T12:41:40.000Z');
  });
  it('regression: E006 promise uses the hour-aware speed when given (dinner peak is slower)', () => {
    const readyAt = new Date('2026-12-01T15:00:00Z'); // 20:30 IST
    const drop = north(MG_ROAD, 4200 / DETOUR_FACTOR); // 1000 s at 4.2 m/s
    expect(istHourOf(readyAt)).toBe(20);
    expect(speedFor(istHourOf(readyAt))).toBe(4.2);
    const promised = computePromisedAt(readyAt, MG_ROAD, drop, speedFor(istHourOf(readyAt)));
    expect(promised.toISOString()).toBe('2026-12-01T15:21:40.000Z');
    expect(computePromisedAt(readyAt, MG_ROAD, drop).getTime()).toBeLessThan(promised.getTime());
  });
  it('istHourOf wraps across midnight', () => {
    expect(istHourOf(new Date('2026-12-01T18:29:00Z'))).toBe(23);
    expect(istHourOf(new Date('2026-12-01T18:30:00Z'))).toBe(0);
  });
});
