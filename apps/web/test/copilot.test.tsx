// T34: copilot answers render as sanitized markdown (AC3); suggested actions never call an endpoint without
// confirmation (AC4); unavailable copilot shows a friendly message.
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SafeMarkdown } from '../src/components/SafeMarkdown.tsx';
import { AnswerView } from '../src/features/ops/copilot/AnswerView.tsx';
import { CopilotPanel } from '../src/features/ops/copilot/CopilotPanel.tsx';
import type { CopilotAnswer } from '../src/features/ops/copilot/types.ts';
import { mockFetch } from './helpers.ts';
import { page, renderRoute } from './render.tsx';

vi.mock('../src/lib/socket.ts', async () => (await import('./fake-socket.ts')).socketModule());
afterEach(() => vi.unstubAllGlobals());
HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
  this.open = true;
};
HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
  this.open = false;
};

const B = '0193a000-0000-7000-8000-000000000b01';

describe('SafeMarkdown (AC3)', () => {
  it('renders markdown, and HTML in the content only as text', () => {
    const { container } = render(
      <SafeMarkdown
        text={'**Priya** won.\n\n- cost `201`\n- Arjun *405*\n\n<script>alert(1)</script><img src=x onerror=alert(2)>'}
      />,
    );
    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('strong')).toHaveTextContent('Priya');
    expect(container.querySelectorAll('li')).toHaveLength(2);
    expect(container.querySelector('code')).toHaveTextContent('201');
    expect(screen.getByText(/<script>alert\(1\)<\/script>/)).toBeInTheDocument();
  });
});

const answer = (over: Partial<CopilotAnswer> = {}): CopilotAnswer => ({
  conversationId: '00000000-0000-7000-8000-0000000000c1',
  answer: 'Order B ran out of riders.',
  citations: [{ toolCallId: 'c1', tool: 'get_order', args: { orderId: B }, rows: 1 }],
  suggestedActions: [{ type: 'RETRY_DISPATCH', orderId: B, label: 'Retry dispatch' }],
  usage: { inputTokens: 1, outputTokens: 1 },
  latencyMs: 10,
  ...over,
});

describe('suggested actions (AC4)', () => {
  it('a suggested action opens a confirmation first; only confirming calls the normal endpoint with a reason', async () => {
    const { calls } = mockFetch(() => ({ status: 202, body: { status: 'DISPATCHING' } }));
    renderRoute(page('/', <AnswerView answer={answer()} />), '/');
    fireEvent.click(screen.getByRole('button', { name: 'Retry dispatch' }));
    expect(calls).toHaveLength(0); // nothing sent yet
    const confirm = screen.getByRole('button', { name: 'Retry' });
    expect(confirm).toBeDisabled(); // reason required
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(calls).toHaveLength(0);

    fireEvent.click(screen.getByRole('button', { name: 'Retry dispatch' }));
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Copilot suggested it' } });
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toMatchObject({ method: 'POST', path: `/api/v1/ops/orders/${B}/retry-dispatch` });
  });

  it('shows the sources used', () => {
    mockFetch(() => ({ status: 200, body: {} }));
    renderRoute(page('/', <AnswerView answer={answer()} />), '/');
    expect(screen.getByText('Sources (1)')).toBeInTheDocument();
    expect(screen.getByText(/get_order\(/)).toHaveTextContent('→ 1 row');
  });
});

describe('copilot panel', () => {
  it('asks, shows the answer, and explains when the copilot is unavailable', async () => {
    let up = false;
    mockFetch(() =>
      up
        ? { status: 200, body: answer({ suggestedActions: [] }) }
        : { status: 503, body: { error: { code: 'DEPENDENCY_UNAVAILABLE', message: 'Copilot unavailable' } } },
    );
    renderRoute(page('/', <CopilotPanel open onClose={() => undefined} />), '/');
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'What happened to order B?' } });
    fireEvent.click(screen.getByRole('button', { name: 'Ask' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('not be configured with an API key');
    up = true;
    fireEvent.click(screen.getByRole('button', { name: 'Ask' }));
    expect(await screen.findByText('Order B ran out of riders.')).toBeInTheDocument();
  });
});
