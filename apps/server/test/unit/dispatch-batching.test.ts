// T21: batching rules (DISPATCH_ENGINE §7).
import { describe, expect, it } from 'vitest';
import { batchRejection, type ActiveOrderForBatch, type NewOrderForBatch } from '../../src/domain/dispatch/batching.ts';
import { MG_ROAD, north } from '../helpers/geo-fixtures.ts';

const ready = new Date('2026-12-01T14:00:00Z');
const cur: ActiveOrderForBatch = {
  restaurantId: 'r1',
  pickup: MG_ROAD,
  drop: north(MG_ROAD, 3000),
  readyAt: ready,
  pickedUp: false,
};
const next = (over: Partial<NewOrderForBatch> = {}): NewOrderForBatch => ({
  restaurantId: 'r1',
  pickup: MG_ROAD,
  drop: north(MG_ROAD, 3500),
  readyAt: new Date(ready.getTime() + 120_000),
  ...over,
});

describe('batchRejection', () => {
  it('accepts a same-restaurant order with nearby drop and close ready time', () => {
    expect(batchRejection([cur], next(), 2)).toBeNull();
  });
  it('rejects when rider capacity is 1', () => expect(batchRejection([cur], next(), 1)).toBe('NO_CAPACITY'));
  it('rejects with zero or two active orders', () => {
    expect(batchRejection([], next(), 2)).toBe('NOT_ONE_ACTIVE');
    expect(batchRejection([cur, cur], next(), 2)).toBe('NOT_ONE_ACTIVE');
  });
  it('rejects a different restaurant', () =>
    expect(batchRejection([cur], next({ restaurantId: 'r2' }), 2)).toBe('DIFFERENT_RESTAURANT'));
  it('rejects once the first order is picked up', () =>
    expect(batchRejection([{ ...cur, pickedUp: true }], next(), 2)).toBe('ALREADY_PICKED_UP'));
  it('rejects ready times more than 5 minutes apart', () =>
    expect(batchRejection([cur], next({ readyAt: new Date(ready.getTime() + 301_000) }), 2)).toBe(
      'READY_TIMES_TOO_FAR',
    ));
  it('rejects drops more than 1.5 km apart', () =>
    expect(batchRejection([cur], next({ drop: north(MG_ROAD, 4600) }), 2)).toBe('DROPS_TOO_FAR'));
  it('rejects drops in opposite directions (route too long)', () =>
    expect(batchRejection([{ ...cur, drop: north(MG_ROAD, 700) }], next({ drop: north(MG_ROAD, -700) }), 2)).toBe(
      'ROUTE_TOO_LONG',
    ));
});
