// T28 (web): config form validation + PUT, live alerts feed, analytics KPI tiles, chart gaps.
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AlertsPage } from '../src/features/ops/AlertsPage.tsx';
import { AnalyticsPage } from '../src/features/ops/AnalyticsPage.tsx';
import { ConfigPage, invalidWeights } from '../src/features/ops/ConfigPage.tsx';
import { LineChart } from '../src/components/LineChart.tsx';
import { fakeSocket } from './fake-socket.ts';
import { mockFetch } from './helpers.ts';
import { page, renderRoute } from './render.tsx';

vi.mock('../src/lib/socket.ts', async () => (await import('./fake-socket.ts')).socketModule());
afterEach(() => vi.unstubAllGlobals());

const WEIGHTS = { food: 1, wait: 0.5, eta: 0.3, acc: 300, stale: 2, load: 120, batch: 60, fair: 4 };
const CONFIG = {
  version: 3,
  strategy: 'SMART',
  weights: WEIGHTS,
  reason: 'initial',
  updatedBy: 'Ops',
  updatedAt: '2026-12-01T10:00:00.000Z',
};

describe('dispatch config page', () => {
  it('flags out-of-range weights and needs a reason before saving; saves with PUT', async () => {
    const { calls } = mockFetch(({ method }) =>
      method === 'PUT' ? { status: 200, body: { ...CONFIG, version: 4 } } : { status: 200, body: CONFIG },
    );
    renderRoute(page('/', <ConfigPage />), '/');
    const save = await screen.findByRole('button', { name: 'Save new version' });
    expect(save).toBeDisabled(); // no reason yet
    fireEvent.change(screen.getByLabelText(/Decline risk/), { target: { value: '5000' } });
    expect(screen.getByText('Must be between 0 and 2000')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Decline risk/), { target: { value: '250' } });
    fireEvent.change(screen.getByLabelText(/Reason for the change/), { target: { value: 'fewer declines' } });
    expect(save).toBeEnabled();
    fireEvent.click(save);
    expect(await screen.findByRole('status')).toHaveTextContent('Saved as version 4');
    expect(calls.some((c) => c.method === 'PUT' && c.path === '/api/v1/ops/config/dispatch')).toBe(true);
  });

  it('invalidWeights checks every range', () => {
    expect(invalidWeights(WEIGHTS)).toEqual([]);
    expect(invalidWeights({ ...WEIGHTS, fair: -1, eta: Number.NaN })).toEqual(['eta', 'fair']);
  });
});

describe('alerts feed', () => {
  it('adds a live ops:alert at the top without a reload', async () => {
    mockFetch(() => ({ status: 200, body: { items: [], nextCursor: null } }));
    renderRoute(page('/', <AlertsPage />), '/');
    expect(await screen.findByText('No alerts')).toBeInTheDocument();
    act(() =>
      fakeSocket.serverEmit('ops:alert', {
        id: '00000000-0000-7000-8000-0000000000a9',
        type: 'RIDER_OFFLINE_WITH_FOOD',
        severity: 'critical',
        orderId: null,
        riderId: null,
        message: 'Rider stopped sending GPS while order is PICKED_UP',
        createdAt: '2026-12-01T10:00:00.000Z',
        resolvedAt: null,
      }),
    );
    expect(await screen.findByText('Rider stopped sending GPS while order is PICKED_UP')).toBeInTheDocument();
    expect(screen.getByText('Critical')).toBeInTheDocument();
  });
});

describe('analytics page', () => {
  it('shows KPI tiles from the summary', async () => {
    mockFetch(({ path }) =>
      path.startsWith('/api/v1/ops/analytics/summary')
        ? {
            status: 200,
            body: {
              from: 'a',
              to: 'b',
              zoneId: null,
              orders: 42,
              delivered: 40,
              cancelled: 2,
              unassignable: 1,
              deliveryP50Sec: 1500,
              deliveryP90Sec: 2400,
              latePct: 7.5,
              riderWaitAvgSec: 120,
              foodWaitAvgSec: 90,
              offerAcceptancePct: 81.2,
              offersPerAssignedOrder: 1.3,
              utilisationPct: 55,
              dispatchLatencyP50Ms: 2.1,
              dispatchLatencyP95Ms: 3.8,
              dispatchLatencyP99Ms: 6,
            },
          }
        : path.startsWith('/api/v1/ops/zones')
          ? { status: 200, body: [] }
          : { status: 200, body: { metric: 'orders', bucket: '1h', points: [] } },
    );
    renderRoute(page('/', <AnalyticsPage />), '/');
    expect(await screen.findByText('42')).toBeInTheDocument();
    expect(screen.getByText('7.5%')).toBeInTheDocument();
    expect(screen.getByText('3.8 ms')).toBeInTheDocument();
    await waitFor(() => expect(screen.getAllByText('No data in this range').length).toBeGreaterThan(0));
  });
});

describe('LineChart', () => {
  it('breaks the line at missing values and lists every point in the table view', () => {
    const { container } = render(
      <LineChart
        title="Late %"
        points={[
          { t: '2026-12-01T10:00:00Z', value: 10 },
          { t: '2026-12-01T11:00:00Z', value: null },
          { t: '2026-12-01T12:00:00Z', value: 20 },
        ]}
        format={(v) => `${v}%`}
        formatTime={(t) => t.slice(11, 16)}
      />,
    );
    const d = container.querySelector('path')!.getAttribute('d')!;
    expect(d.match(/M/g)).toHaveLength(2); // two separate segments, not drawn through the gap
    expect(screen.getAllByRole('row')).toHaveLength(4);
  });
});
