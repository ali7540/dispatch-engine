// T27: decision explainer (AC2 component level: shows the API numbers unchanged; "why chosen" from terms),
// reassign needs a reason and posts it (AC3 component level).
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CandidateBreakdown, DispatchDecision, OpsOrderDetail } from '@de/shared';
import { RiderDrawerBody } from '../src/features/ops/LiveMap.tsx';
import { OrderDetailPage } from '../src/features/ops/OrderDetailPage.tsx';
import { termDiffs, whyChosen } from '../src/features/ops/explain.ts';
import { mockFetch } from './helpers.ts';
import { page, renderRoute } from './render.tsx';

vi.mock('../src/lib/socket.ts', async () => (await import('./fake-socket.ts')).socketModule());
afterEach(() => vi.unstubAllGlobals());

// jsdom has no <dialog> methods.
HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
  this.open = true;
};
HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
  this.open = false;
};

const A = '00000000-0000-7000-8000-00000000000a';
const B = '00000000-0000-7000-8000-00000000000b';
const OID = '00000000-0000-7000-8000-0000000000b1';
const ZERO = { food: 0, wait: 0, eta: 0, acc: 0, stale: 0, load: 0, batch: 0, fair: 0 };

const cand = (rank: number, riderId: string, riderName: string, terms: Partial<typeof ZERO>): CandidateBreakdown => {
  const t = { ...ZERO, ...terms };
  return {
    rank,
    riderId,
    riderName,
    distanceM: 500 * rank,
    etaPickupSec: 120 * rank,
    arrivalAt: '2026-12-01T12:10:00.000Z',
    riderWaitSec: 0,
    foodWaitSec: 0,
    pAccept: 0.8,
    gpsAgeSec: 3,
    activeOrders: 0,
    isBatch: false,
    idleMinutes: 5,
    terms: t,
    cost: Math.round(Object.values(t).reduce((a, b) => a + b, 0) * 100) / 100,
  };
};

const decision = (over: Partial<DispatchDecision> = {}): DispatchDecision => ({
  id: '00000000-0000-7000-8000-0000000000d1',
  orderId: OID,
  attemptNo: 1,
  strategy: 'SMART',
  configVersion: 1,
  decidedAt: '2026-12-01T12:00:00.000Z',
  latencyMs: 3.42,
  radiusM: 2000,
  candidatesConsidered: 2,
  chosenRiderId: A,
  outcome: 'OFFERED',
  weights: {},
  modelVersions: { eta: 'heuristic-v1' },
  candidates: [
    cand(1, A, 'Asha', { eta: 36, acc: 60, food: 10 }),
    cand(2, B, 'Bilal', { eta: 72, acc: 45, food: 40.5 }),
  ],
  ...over,
});

describe('why chosen', () => {
  it('names the winner, the margin and the deciding terms', () => {
    expect(whyChosen(decision())).toBe(
      'Asha beat Bilal by 51.5 cost points mainly on pickup travel (36) and food waiting (30.5), despite decline risk (-15).',
    );
  });

  it('NEAREST explains by distance; no candidates explains the radius', () => {
    expect(whyChosen(decision({ strategy: 'NEAREST' }))).toBe(
      'Asha was the nearest rider (500 m vs 1000 m for Bilal).',
    );
    expect(whyChosen(decision({ outcome: 'NO_CANDIDATES', candidates: [], chosenRiderId: null }))).toBe(
      'No eligible rider within 2.0 km.',
    );
  });

  it('termDiffs sorts by absolute advantage and drops ties', () => {
    const d = decision();
    expect(termDiffs(d.candidates[0]!, d.candidates[1]!).map((x) => x.term)).toEqual(['eta', 'food', 'acc']);
  });
});

const detail = (status: OpsOrderDetail['status']): OpsOrderDetail => ({
  id: OID,
  status,
  version: 4,
  restaurant: { id: A, name: 'Dosa Corner', location: { lat: 12.97, lng: 77.6 } },
  customerId: B,
  items: [],
  itemsTotalPaise: 24000,
  deliveryFeePaise: 3000,
  totalPaise: 27000,
  dropZoneId: A,
  note: null,
  prepSec: 900,
  readyAtEstimate: null,
  foodReadyAt: null,
  dispatchAt: null,
  promisedAt: null,
  assignedRider: { id: A, firstName: 'Asha' },
  placedAt: '2026-12-01T11:50:00.000Z',
  acceptedAt: null,
  assignedAt: null,
  pickedUpAt: null,
  deliveredAt: null,
  cancelledAt: null,
  cancelReason: null,
  pickupZoneId: A,
  late: false,
  timeline: [],
  offers: [],
  decisions: [decision()],
});

describe('order detail', () => {
  it('AC2: the decision table shows the API numbers unchanged and the chosen rider', async () => {
    mockFetch(() => ({ status: 200, body: detail('ASSIGNED') }));
    renderRoute(page('/ops/orders/:id', <OrderDetailPage />), `/ops/orders/${OID}`);
    const table = await screen.findByRole('region', { name: 'Dispatch attempt 1' });
    expect(within(table).getByTestId('cost-1')).toHaveTextContent('106');
    expect(within(table).getByTestId('cost-2')).toHaveTextContent('157.5');
    expect(within(table).getByText('(chosen)')).toBeInTheDocument();
    expect(within(table).getByTestId('why-chosen')).toHaveTextContent('Asha beat Bilal by 51.5 cost points');
  });

  it('AC3: reassign needs a reason, then posts it', async () => {
    const { calls } = mockFetch(({ method }) =>
      method === 'POST' ? { status: 202, body: { status: 'DISPATCHING' } } : { status: 200, body: detail('ASSIGNED') },
    );
    renderRoute(page('/ops/orders/:id', <OrderDetailPage />), `/ops/orders/${OID}`);
    fireEvent.click(await screen.findByRole('button', { name: 'Reassign rider' }));
    const confirm = screen.getByRole('button', { name: 'Reassign' });
    expect(confirm).toBeDisabled();
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Rider has a flat tyre' } });
    expect(confirm).toBeEnabled();
    fireEvent.click(confirm);
    await waitFor(() => expect(calls.some((c) => c.method === 'POST')).toBe(true));
    const post = calls.find((c) => c.method === 'POST')!;
    expect(post.path).toBe(`/api/v1/ops/orders/${OID}/reassign`);
  });

  it('no reassign button once the food is picked up', async () => {
    mockFetch(() => ({ status: 200, body: detail('PICKED_UP') }));
    renderRoute(page('/ops/orders/:id', <OrderDetailPage />), `/ops/orders/${OID}`);
    await screen.findByRole('region', { name: 'Dispatch attempt 1' });
    expect(screen.queryByRole('button', { name: 'Reassign rider' })).toBeNull();
  });
});

describe('demand heatmap scale', () => {
  it('is light for zero, darkest at the max, monotonic in between', async () => {
    const { demandColor, DEMAND_RAMP } = await import('../src/features/ops/demand.ts');
    expect(demandColor(0, 10)).toBe(DEMAND_RAMP[0]);
    expect(demandColor(10, 10)).toBe(DEMAND_RAMP.at(-1));
    const idx = [1, 3, 5, 7, 9].map((v) => DEMAND_RAMP.indexOf(demandColor(v, 10)));
    expect(idx).toEqual([...idx].sort((a, b) => a - b));
    expect(demandColor(5, 0)).toBe(DEMAND_RAMP[0]);
  });
});

describe('rider drawer (T36)', () => {
  const RID = '00000000-0000-7000-8000-0000000000c1';
  const rider = (accountStatus: string) => ({
    id: RID,
    name: 'Asha Rao',
    vehicle: 'BIKE',
    accountStatus,
    status: 'BUSY',
    location: { lat: 12.97, lng: 77.6 },
    gpsAgeSec: 3,
    activeOrders: 1,
    shiftStartedAt: '2026-12-01T11:00:00.000Z',
    recentOffers: [],
  });

  it('suspend needs a reason, posts it, then shows the rider as suspended', async () => {
    let suspended = false;
    const { calls, fn } = mockFetch(({ method }) => {
      if (method === 'POST') {
        suspended = true;
        return {
          status: 200,
          body: {
            riderId: RID,
            accountStatus: 'SUSPENDED',
            offerWithdrawn: false,
            redispatchedOrderIds: [OID],
            alertedOrderIds: [],
          },
        };
      }
      return { status: 200, body: rider(suspended ? 'SUSPENDED' : 'ACTIVE') };
    });
    renderRoute(page('/ops/map', <RiderDrawerBody riderId={RID} />), '/ops/map');
    fireEvent.click(await screen.findByRole('button', { name: 'Suspend rider' }));
    const confirm = screen.getByRole('button', { name: 'Suspend' });
    expect(confirm).toBeDisabled();
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Repeated complaints' } });
    fireEvent.click(confirm);
    await waitFor(() => expect(calls.some((c) => c.method === 'POST')).toBe(true));
    expect(calls.find((c) => c.method === 'POST')!.path).toBe(`/api/v1/ops/riders/${RID}/suspend`);
    const init = fn.mock.calls.find(([, i]) => i?.method === 'POST')![1]!;
    expect(JSON.parse(String(init.body))).toEqual({ reason: 'Repeated complaints' });
    expect(await screen.findByRole('status')).toHaveTextContent('Suspended');
    expect(screen.queryByRole('button', { name: 'Suspend rider' })).toBeNull();
  });
});
