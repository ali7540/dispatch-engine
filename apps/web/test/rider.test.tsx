// T26: offer countdown expiry (AC1), accept idempotency (AC2), picked-up blocked + geofence distance (AC3),
// simulated movement helper.
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState, type ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { OfferView, RiderTask } from '@de/shared';
import { OfferCard } from '../src/features/rider/OfferCard.tsx';
import { TaskCard } from '../src/features/rider/TaskCard.tsx';
import { distanceM, stepToward } from '../src/features/rider/movement.ts';
import { mockFetch } from './helpers.ts';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const withQuery = (ui: ReactElement) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { mutations: { retry: false } } })}>
      {ui}
    </QueryClientProvider>,
  );

const OFFER: OfferView = {
  id: '00000000-0000-7000-8000-0000000000f1',
  orderId: '00000000-0000-7000-8000-0000000000b1',
  restaurant: { name: 'Dosa Corner', location: { lat: 12.97, lng: 77.6 } },
  dropArea: { zoneName: 'Indiranagar', approxDistanceM: 2400 },
  pickupDistanceM: 650,
  payoutPaise: 4500,
  isBatch: false,
  // Fixed instants (two Date.now() calls could land 1 ms apart → a 20.001 s offer showing "21s"; ERRORS E014).
  sentAt: '2026-12-01T12:00:00.000Z',
  expiresAt: '2026-12-01T12:00:20.000Z',
};

describe('offer card', () => {
  it('AC1: the countdown reaches 0 and the card is replaced (regression: E014 fixed fixture times)', () => {
    vi.useFakeTimers({ now: new Date(OFFER.sentAt) });
    function OfferSlot() {
      const [o, set] = useState<OfferView | null>(OFFER);
      return o ? (
        <OfferCard offer={o} onExpired={() => set(null)} onDone={() => set(null)} />
      ) : (
        <p>Waiting for orders</p>
      );
    }
    withQuery(<OfferSlot />);
    expect(screen.getByRole('timer')).toHaveTextContent('20s');
    act(() => vi.advanceTimersByTime(20_250));
    expect(screen.queryByRole('article', { name: 'New delivery offer' })).toBeNull();
    expect(screen.getByText('Waiting for orders')).toBeInTheDocument();
  });

  it('AC2: a double tap on Accept sends one request with an Idempotency-Key', async () => {
    const { calls } = mockFetch(({ path }) =>
      path.endsWith('/accept') ? { status: 200, body: { order: {} } } : undefined,
    );
    const onDone = vi.fn();
    withQuery(<OfferCard offer={OFFER} onExpired={() => undefined} onDone={onDone} />);
    const button = screen.getByRole('button', { name: 'Accept' });
    fireEvent.click(button);
    fireEvent.click(button);
    await waitFor(() => expect(onDone).toHaveBeenCalledWith(true));
    expect(calls).toHaveLength(1);
    expect(calls[0]!.headers['idempotency-key']).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('shows the server message when the offer already expired', async () => {
    mockFetch(() => ({ status: 410, body: { error: { code: 'OFFER_EXPIRED', message: 'This offer has expired' } } }));
    withQuery(<OfferCard offer={OFFER} onExpired={() => undefined} onDone={() => undefined} />);
    fireEvent.click(screen.getByRole('button', { name: 'Accept' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('This offer has expired');
  });
});

const TASK: RiderTask = {
  orderId: OFFER.orderId,
  status: 'AT_PICKUP',
  nextAction: 'PICK_UP',
  restaurant: OFFER.restaurant,
  drop: { lat: 12.98, lng: 77.64 },
  dropAddress: 'Flat 1',
  foodReady: false,
  payoutPaise: 4500,
};

describe('task card (AC3)', () => {
  it('"Picked up" is disabled with the reason until the food is ready', () => {
    withQuery(<TaskCard task={TASK} here={null} onDone={() => undefined} />);
    expect(screen.getByRole('button', { name: 'Picked up' })).toBeDisabled();
    expect(screen.getByText('Waiting for the restaurant to mark the food ready')).toBeInTheDocument();
  });

  it('a geofence refusal shows the distance', async () => {
    mockFetch(() => ({
      status: 409,
      body: {
        error: {
          code: 'INVALID_TRANSITION',
          message: 'You must be within 150 m of the restaurant.',
          details: { reason: 'OUTSIDE_GEOFENCE', distanceM: 420 },
        },
      },
    }));
    withQuery(<TaskCard task={{ ...TASK, foodReady: true }} here={null} onDone={() => undefined} />);
    fireEvent.click(screen.getByRole('button', { name: 'Picked up' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'You must be within 150 m of the restaurant. You are 420 m away.',
    );
  });
});

describe('simulated movement', () => {
  it('steps toward the target and stops exactly on it', () => {
    const from = { lat: 12.96, lng: 77.6 };
    const to = { lat: 12.97, lng: 77.6 };
    const p = stepToward(from, to, 100);
    expect(distanceM(from, p)).toBeCloseTo(100, 0);
    expect(stepToward(p, to, 5000)).toEqual(to);
  });
});
