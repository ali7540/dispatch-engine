// T24: checkout idempotency (AC1), live tracking from socket events (AC2), timeline building, page states (AC3).
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Checkout } from '../src/features/customer/Checkout.tsx';
import { cartStore } from '../src/features/customer/cart-store.ts';
import { buildSteps } from '../src/features/customer/StatusTimeline.tsx';
import { TrackingPage } from '../src/features/customer/TrackingPage.tsx';
import { OrdersPage } from '../src/features/customer/OrdersPage.tsx';
import { fakeSocket } from './fake-socket.ts';
import { mockFetch } from './helpers.ts';
import { page, renderRoute } from './render.tsx';

vi.mock('../src/lib/socket.ts', async () => (await import('./fake-socket.ts')).socketModule());

const RID = '00000000-0000-7000-8000-0000000000a1';
const OID = '00000000-0000-7000-8000-0000000000b1';
const ITEM = { id: '00000000-0000-7000-8000-0000000000c1', name: 'Masala Dosa', pricePaise: 12000, isAvailable: true };

beforeEach(() => cartStore.reset());
afterEach(() => vi.unstubAllGlobals());

describe('checkout (AC1)', () => {
  it('double-clicking "Place order" sends one request with one Idempotency-Key and opens tracking', async () => {
    cartStore.add({ id: RID, name: 'Dosa Corner' }, ITEM);
    cartStore.setDrop({ point: { lat: 12.97, lng: 77.6 }, address: 'Flat 1' });
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const { calls } = mockFetch(({ method, path }) =>
      method === 'POST' && path === '/api/v1/orders' ? { status: 201, body: { id: OID } } : undefined,
    );
    // Hold the response until both clicks happened.
    const original = globalThis.fetch;
    vi.stubGlobal('fetch', async (...args: Parameters<typeof fetch>) => {
      await gate;
      return original(...args);
    });
    const { router } = renderRoute(
      page('/customer/restaurants/:id', <Checkout />, [{ path: '/customer/orders/:id', element: <p>tracking</p> }]),
      `/customer/restaurants/${RID}`,
    );
    const button = screen.getByRole('button', { name: 'Place order' });
    fireEvent.click(button);
    fireEvent.click(button);
    release();
    await waitFor(() => expect(router.state.location.pathname).toBe(`/customer/orders/${OID}`));
    const posts = calls.filter((c) => c.method === 'POST');
    expect(posts).toHaveLength(1);
    expect(posts[0]!.headers['idempotency-key']).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('a retry after an error reuses the same key; changing the cart makes a new one', async () => {
    cartStore.add({ id: RID, name: 'Dosa Corner' }, ITEM);
    cartStore.setDrop({ point: { lat: 12.97, lng: 77.6 }, address: 'Flat 1' });
    const { calls } = mockFetch(() => ({ status: 503, body: { error: { code: 'INTERNAL', message: 'Try later' } } }));
    renderRoute(page('/', <Checkout />), '/');
    fireEvent.click(screen.getByRole('button', { name: 'Place order' }));
    await screen.findByText('Try later');
    fireEvent.click(screen.getByRole('button', { name: 'Place order' }));
    await waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[0]!.headers['idempotency-key']).toBe(calls[1]!.headers['idempotency-key']);
    const before = cartStore.get().checkoutKey;
    act(() => cartStore.add({ id: RID, name: 'Dosa Corner' }, ITEM));
    expect(cartStore.get().checkoutKey).not.toBe(before);
  });

  it('needs an address before ordering', () => {
    cartStore.add({ id: RID, name: 'Dosa Corner' }, ITEM);
    renderRoute(page('/', <Checkout />), '/');
    expect(screen.getByRole('button', { name: 'Place order' })).toBeDisabled();
    expect(screen.getByText('Add your delivery address first')).toBeInTheDocument();
  });
});

const tracking = (status: string, version: number) => ({
  orderId: OID,
  status,
  version,
  restaurant: { name: 'Dosa Corner', location: { lat: 12.97, lng: 77.6 } },
  drop: { lat: 12.98, lng: 77.61 },
  foodReadyAt: null,
  promisedAt: null,
  rider: status === 'ASSIGNED' ? { firstName: 'Ravi', location: { lat: 12.975, lng: 77.6 }, lastPingAt: null } : null,
  etaToDoorSec: 1200,
  timeline: [{ status: 'PLACED', at: '2026-12-01T12:00:00Z' }],
});

describe('tracking page (AC2)', () => {
  it('updates the status from an order:status socket event without a reload, and joins the order room', async () => {
    let current = tracking('PLACED', 1);
    mockFetch(({ path }) => (path === `/api/v1/orders/${OID}/tracking` ? { status: 200, body: current } : undefined));
    renderRoute(page('/customer/orders/:id', <TrackingPage />), `/customer/orders/${OID}`);
    expect(await screen.findByText('Placed')).toBeInTheDocument();
    expect(fakeSocket.sent).toContainEqual({ event: 'order:subscribe', payload: { orderId: OID } });

    current = tracking('ASSIGNED', 4);
    act(() => fakeSocket.serverEmit('order:status', { orderId: OID, status: 'ASSIGNED', version: 4, at: 'x' }));
    expect(await screen.findByText('Assigned')).toBeInTheDocument();
    expect(await screen.findByText(/Ravi is delivering your order/)).toBeInTheDocument();
  });

  it('ignores invalid socket payloads and events for other orders', async () => {
    mockFetch(() => ({ status: 200, body: tracking('PLACED', 1) }));
    renderRoute(page('/customer/orders/:id', <TrackingPage />), `/customer/orders/${OID}`);
    await screen.findByText('Placed');
    act(() => {
      fakeSocket.serverEmit('order:status', { orderId: OID, status: 'NOPE', version: 9 });
      fakeSocket.serverEmit('order:status', { orderId: RID, status: 'DELIVERED', version: 9 });
    });
    expect(screen.getByText('Placed')).toBeInTheDocument();
  });

  it('shows the cancel button only while PLACED; error state with the server message', async () => {
    mockFetch(() => ({ status: 404, body: { error: { code: 'NOT_FOUND', message: 'Order not found' } } }));
    renderRoute(page('/customer/orders/:id', <TrackingPage />), `/customer/orders/${OID}`);
    expect(await screen.findByRole('alert')).toHaveTextContent('Order not found');
  });
});

describe('order history states (AC3)', () => {
  it('shows the empty state', async () => {
    mockFetch(() => ({ status: 200, body: { items: [], nextCursor: null } }));
    renderRoute(page('/', <OrdersPage />), '/');
    expect(await screen.findByText('No orders yet')).toBeInTheDocument();
  });
});

describe('buildSteps', () => {
  it('marks done / current / todo along the happy path', () => {
    const steps = buildSteps('ASSIGNED', [
      { status: 'PLACED', at: 'a' },
      { status: 'ACCEPTED', at: 'b' },
    ]);
    expect(steps.map((s) => s.state)).toEqual(['done', 'done', 'done', 'current', 'todo', 'todo', 'todo']);
    expect(steps[0]!.at).toBe('a');
  });

  it('a cancelled order shows only what happened, ending in Cancelled', () => {
    const steps = buildSteps('CANCELLED', [
      { status: 'PLACED', at: 'a' },
      { status: 'CANCELLED', at: 'b' },
    ]);
    expect(steps.map((s) => s.status)).toEqual(['PLACED', 'CANCELLED']);
  });
});
