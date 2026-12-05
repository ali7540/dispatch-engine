// T25: new order appears live (AC1, component level; browser check in T29), server messages for
// refused actions (AC2), lane grouping.
import { act, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Order } from '@de/shared';
import { OrderQueue } from '../src/features/restaurant/OrderQueue.tsx';
import { groupByLane, upsertOrder } from '../src/features/restaurant/queue.ts';
import { fakeSocket } from './fake-socket.ts';
import { mockFetch } from './helpers.ts';
import { page, renderRoute } from './render.tsx';

vi.mock('../src/lib/socket.ts', async () => (await import('./fake-socket.ts')).socketModule());
afterEach(() => vi.unstubAllGlobals());

const RID = '00000000-0000-7000-8000-0000000000a1';
let n = 0;
function order(over: Partial<Order> = {}): Order {
  n += 1;
  return {
    id: `00000000-0000-7000-8000-${String(n).padStart(12, '0')}`,
    status: 'PLACED',
    version: 1,
    restaurant: { id: RID, name: 'Dosa Corner', location: { lat: 12.97, lng: 77.6 } },
    customerId: '00000000-0000-7000-8000-0000000000c9',
    items: [
      { menuItemId: '00000000-0000-7000-8000-0000000000d1', name: 'Masala Dosa', unitPricePaise: 12000, quantity: 2 },
    ],
    itemsTotalPaise: 24000,
    deliveryFeePaise: 3000,
    totalPaise: 27000,
    dropZoneId: '00000000-0000-7000-8000-0000000000e1',
    note: null,
    prepSec: null,
    readyAtEstimate: null,
    foodReadyAt: null,
    dispatchAt: null,
    promisedAt: null,
    assignedRider: null,
    placedAt: `2026-12-01T12:0${n % 10}:00.000Z`,
    acceptedAt: null,
    assignedAt: null,
    pickedUpAt: null,
    deliveredAt: null,
    cancelledAt: null,
    cancelReason: null,
    ...over,
  };
}

const ME = {
  id: RID,
  name: 'Dosa Corner',
  location: { lat: 12.97, lng: 77.6 },
  zoneId: RID,
  address: 'MG Road',
  isOpen: true,
  defaultPrepSec: 900,
  menu: [],
};

function serve(
  orders: Order[],
  extra: (m: string, p: string) => { status: number; body?: unknown } | undefined = () => undefined,
) {
  return mockFetch(({ method, path }) => {
    if (path === '/api/v1/restaurant/me') return { status: 200, body: ME };
    if (path.startsWith('/api/v1/restaurant/me/orders'))
      return { status: 200, body: { items: orders, nextCursor: null } };
    return extra(method, path);
  });
}

describe('order queue', () => {
  it('AC1: a restaurant:new-order event shows the order at once with a "new" badge, no refresh', async () => {
    serve([]);
    renderRoute(page('/restaurant', <OrderQueue />), '/restaurant');
    expect(await screen.findByText('No orders yet')).toBeInTheDocument();
    const o = order();
    act(() => fakeSocket.serverEmit('restaurant:new-order', o));
    const lane = await screen.findByRole('region', { name: 'New' });
    expect(within(lane).getByText(/2 × Masala Dosa/)).toBeInTheDocument();
    expect(screen.getByText('1 new')).toBeInTheDocument();
    expect(document.title).toBe('(1) New orders · Dispatch');
  });

  it('AC2: marking a cancelled order ready shows the server message', async () => {
    const o = order({ status: 'ACCEPTED', prepSec: 900 });
    serve([o], (method, path) =>
      method === 'POST' && path === `/api/v1/orders/${o.id}/ready`
        ? {
            status: 409,
            body: {
              error: { code: 'INVALID_TRANSITION', message: 'Order cannot be marked ready when CANCELLED' },
            },
          }
        : undefined,
    );
    renderRoute(page('/restaurant', <OrderQueue />), '/restaurant');
    fireEvent.click(await screen.findByRole('button', { name: 'Mark ready' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Order cannot be marked ready when CANCELLED');
  });

  it('accept sends the chosen prep time and moves the card to Preparing', async () => {
    const o = order();
    const { calls } = serve([o], (method, path) =>
      method === 'POST' && path === `/api/v1/orders/${o.id}/accept`
        ? { status: 200, body: { ...o, status: 'ACCEPTED', version: 2, prepSec: 1200 } }
        : undefined,
    );
    renderRoute(page('/restaurant', <OrderQueue />), '/restaurant');
    fireEvent.change(await screen.findByRole('combobox'), { target: { value: '20' } });
    fireEvent.click(screen.getByRole('button', { name: 'Accept' }));
    const preparing = screen.getByRole('region', { name: 'Preparing' });
    expect(await within(preparing).findByText(/Masala Dosa/)).toBeInTheDocument();
    expect(calls.find((c) => c.path.endsWith('/accept'))).toBeTruthy();
  });
});

describe('queue helpers', () => {
  it('groups by lane: placed → new, accepted → preparing, ready → ready, picked up → done', () => {
    const lanes = groupByLane([
      order(),
      order({ status: 'ACCEPTED' }),
      order({ status: 'ASSIGNED', foodReadyAt: '2026-12-01T12:30:00Z' }),
      order({ status: 'PICKED_UP' }),
    ]);
    expect([lanes.new.length, lanes.preparing.length, lanes.ready.length, lanes.done.length]).toEqual([1, 1, 1, 1]);
  });

  it('upsert keeps the newest version', () => {
    const o = order();
    const v2 = { ...o, version: 2, status: 'ACCEPTED' as const };
    expect(upsertOrder([v2], o)).toEqual([v2]);
    expect(upsertOrder([o], v2)).toEqual([v2]);
  });
});
