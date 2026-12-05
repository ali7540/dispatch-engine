// T23 AC1: Countdown reaches 0 and calls onExpire exactly once.
import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Countdown } from '../src/components/Countdown.tsx';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('Countdown', () => {
  it('counts down from the deadline and fires onExpire once at 0', () => {
    let now = 1_000_000;
    const onExpire = vi.fn();
    render(<Countdown until={new Date(now + 3000)} onExpire={onExpire} now={() => now} />);
    expect(screen.getByRole('timer')).toHaveTextContent('3s');
    act(() => {
      now += 1000;
      vi.advanceTimersByTime(250);
    });
    expect(screen.getByRole('timer')).toHaveTextContent('2s');
    act(() => {
      now += 5000;
      vi.advanceTimersByTime(1000);
    });
    expect(screen.getByRole('timer')).toHaveTextContent('0s');
    expect(onExpire).toHaveBeenCalledOnce();
  });

  it('an already-past deadline shows 0 and expires immediately', () => {
    const onExpire = vi.fn();
    render(<Countdown until={new Date(0)} onExpire={onExpire} now={() => 5000} />);
    expect(screen.getByRole('timer')).toHaveTextContent('0s');
    expect(onExpire).toHaveBeenCalledOnce();
  });
});
