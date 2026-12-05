// T13: candidate filtering, SMART/NEAREST scoring, tie-break, explanations.
// The first test reproduces Order A from evals/copilot/eval-world.md exactly (costs 201 / 400 / 405).
import { describe, expect, it } from 'vitest';
import { DEFAULT_WEIGHTS, GPS_STALE_SEC } from '../../src/domain/dispatch/config.ts';
import { exclusionReason, filterCandidates } from '../../src/domain/dispatch/candidates.ts';
import { acceptanceProbability, heuristicEtaSec } from '../../src/domain/dispatch/estimates.ts';
import { decisionRecord, whyChosen } from '../../src/domain/dispatch/explain.ts';
import { compareScored, rankCandidates, scoreCandidate } from '../../src/domain/dispatch/scoring.ts';
import type { OrderToDispatch, RiderCandidate } from '../../src/domain/dispatch/types.ts';
import { SeededRng } from '../../src/lib/clock.ts';

const R = 6_371_000;
const PICKUP = { lat: 12.9352, lng: 77.6245 }; // Koramangala
const north = (m: number) => ({ lat: PICKUP.lat + (m / R) * (180 / Math.PI), lng: PICKUP.lng });
const NOW = new Date('2026-12-01T14:10:00Z');
const order: OrderToDispatch = {
  orderId: 'A',
  pickup: PICKUP,
  drop: north(3000),
  readyAt: new Date('2026-12-01T14:20:00Z'),
  excludedRiderIds: [],
};

const rider = (over: Partial<RiderCandidate> & { riderId: string }): RiderCandidate => ({
  position: north(1000),
  gpsAgeSec: 5,
  status: 'IDLE',
  activeOrders: 0,
  maxBatch: 2,
  hasPendingOffer: false,
  suspended: false,
  acceptanceRate7d: 0.8,
  idleMinutes: 0,
  ...over,
});

describe('SMART scoring — eval-world Order A', () => {
  const riders = [
    rider({ riderId: 'R1-arjun', position: north(600), gpsAgeSec: 5, idleMinutes: 2 }),
    rider({ riderId: 'R2-priya', position: north(1500), gpsAgeSec: 3, idleMinutes: 10 }),
    rider({ riderId: 'R3-rahul', position: north(3000), gpsAgeSec: 25, idleMinutes: 30 }),
  ];
  const est: Record<string, { etaPickupSec: number; pAccept: number }> = {
    'R1-arjun': { etaPickupSec: 160, pAccept: 0.55 },
    'R2-priya': { etaPickupSec: 400, pAccept: 0.95 },
    'R3-rahul': { etaPickupSec: 800, pAccept: 0.9 },
  };
  const ranked = rankCandidates('SMART', riders, order, NOW, DEFAULT_WEIGHTS, (r) => est[r.riderId]!);

  it('ranks Priya (201), Rahul (400), Arjun (405)', () => {
    expect(ranked.map((c) => [c.riderId, c.cost])).toEqual([
      ['R2-priya', 201],
      ['R3-rahul', 400],
      ['R1-arjun', 405],
    ]);
  });

  it('term breakdown matches the hand-computed table', () => {
    const arjun = ranked.find((c) => c.riderId === 'R1-arjun')!;
    expect(arjun.riderWaitSec).toBe(440);
    expect(arjun.terms).toEqual({ food: 0, wait: 220, eta: 48, acc: 135, stale: 10, load: 0, batch: 0, fair: -8 });
    const rahul = ranked.find((c) => c.riderId === 'R3-rahul')!;
    expect(rahul.foodWaitSec).toBe(200);
    expect(rahul.terms.fair).toBe(-120); // capped at 30 min
    expect(ranked[0]!.distanceM).toBe(1500);
  });

  it('decision record keeps rank, ISO times and terms; whyChosen names the biggest advantages', () => {
    const rec = decisionRecord(ranked);
    expect(rec[0]).toMatchObject({ rank: 1, riderId: 'R2-priya', arrivalAt: '2026-12-01T14:16:40.000Z', cost: 201 });
    expect(whyChosen(rec[0]!, rec[1])).toBe(
      'Cost 201 vs 400 (better by 199): lower food waiting (-200) and pickup travel time (-120).',
    );
    expect(whyChosen(rec[0]!, undefined)).toBe('Only eligible rider.');
  });
});

describe('NEAREST baseline', () => {
  it('ranks purely by distance, ignoring readiness and acceptance', () => {
    const riders = [
      rider({ riderId: 'far', position: north(2000) }),
      rider({ riderId: 'near', position: north(300), gpsAgeSec: 29 }),
    ];
    const ranked = rankCandidates('NEAREST', riders, order, NOW, DEFAULT_WEIGHTS, () => ({
      etaPickupSec: 1,
      pAccept: 0.05,
    }));
    expect(ranked.map((c) => c.riderId)).toEqual(['near', 'far']);
    expect(ranked[0]!.cost).toBe(300);
  });
});

describe('candidate filter', () => {
  it('invariant: INV-6 stale riders are never candidates', () => {
    const fresh = rider({ riderId: 'fresh', gpsAgeSec: GPS_STALE_SEC });
    const stale = rider({ riderId: 'stale', gpsAgeSec: GPS_STALE_SEC + 1 });
    expect(filterCandidates([fresh, stale], order).map((r) => r.riderId)).toEqual(['fresh']);
  });

  it('excludes suspended, offline, reserved, full, excluded and non-batchable busy riders (R1 finding 1)', () => {
    const o = { ...order, excludedRiderIds: ['declined'] };
    const cases: [RiderCandidate, string | null][] = [
      [rider({ riderId: 'ok' }), null],
      [rider({ riderId: 's', suspended: true }), 'SUSPENDED'],
      [rider({ riderId: 'off', status: 'OFFLINE' }), 'OFFLINE'],
      [rider({ riderId: 'declined' }), 'EXCLUDED_FOR_ORDER'],
      [rider({ riderId: 'res', status: 'RESERVED', hasPendingOffer: true }), 'PENDING_OFFER'],
      [rider({ riderId: 'full', status: 'BUSY', activeOrders: 2 }), 'AT_CAPACITY'],
      [rider({ riderId: 'busy', status: 'BUSY', activeOrders: 1 }), 'BUSY_NOT_BATCHABLE'],
      [rider({ riderId: 'batch', status: 'BUSY', activeOrders: 1, batchRemainingSec: 120 }), null],
    ];
    for (const [r, expected] of cases) expect(exclusionReason(r, o), r.riderId).toBe(expected);
  });
});

describe('tie-break and determinism', () => {
  it('equal cost → lower GPS age → lower rider id', () => {
    const base = scoreCandidate('SMART', rider({ riderId: 'x' }), order, NOW, DEFAULT_WEIGHTS, {
      etaPickupSec: 300,
      pAccept: 0.9,
    });
    const mk = (riderId: string, gpsAgeSec: number) => ({ ...base, riderId, gpsAgeSec, cost: 100 });
    const sorted = [mk('b', 5), mk('a', 5), mk('c', 1)].sort(compareScored);
    expect(sorted.map((s) => s.riderId)).toEqual(['c', 'a', 'b']);
  });

  it('1,000 random worlds: deterministic, finite costs, ranking is a permutation', () => {
    const rng = new SeededRng(7);
    for (let w = 0; w < 1000; w++) {
      const riders = Array.from({ length: 1 + rng.int(0, 12) }, (_, i) =>
        rider({
          riderId: `r${i}`,
          position: north(rng.int(0, 7000)),
          gpsAgeSec: rng.int(0, 30),
          idleMinutes: rng.int(0, 90),
          activeOrders: rng.int(0, 1),
          batchRemainingSec: rng.next() < 0.3 ? rng.int(0, 600) : null,
        }),
      );
      const est = (r: RiderCandidate) => ({
        etaPickupSec: heuristicEtaSec(r.position, order.pickup),
        pAccept: 0.5 + (r.idleMinutes % 5) / 10,
      });
      const a = rankCandidates('SMART', riders, order, NOW, DEFAULT_WEIGHTS, est);
      const b = rankCandidates('SMART', [...riders].reverse(), order, NOW, DEFAULT_WEIGHTS, est);
      expect(a.map((c) => c.riderId)).toEqual(b.map((c) => c.riderId));
      expect(a.every((c) => Number.isFinite(c.cost))).toBe(true);
      expect(new Set(a.map((c) => c.riderId)).size).toBe(riders.length);
    }
  });
});

describe('estimates', () => {
  it('acceptance probability falls with distance beyond 2 km and is clamped', () => {
    const near = acceptanceProbability({ rate7d: 0.9, pickupKm: 1, payoutPaise: 5000 });
    const far = acceptanceProbability({ rate7d: 0.9, pickupKm: 6, payoutPaise: 5000 });
    expect(near).toBeCloseTo(0.9, 6);
    expect(far).toBeCloseTo(0.9 * Math.exp(-1), 6);
    expect(acceptanceProbability({ rate7d: 0, pickupKm: 1, payoutPaise: 5000 })).toBe(0.05);
    expect(acceptanceProbability({ rate7d: null, pickupKm: 1, payoutPaise: 5000 })).toBeCloseTo(0.8, 6);
    // smoothing with a known offer count: 0.5 over 10 offers → (5 + 8) / 20 = 0.65
    expect(acceptanceProbability({ rate7d: 0.5, offers7d: 10, pickupKm: 1, payoutPaise: 5000 })).toBeCloseTo(0.65, 6);
  });
});
