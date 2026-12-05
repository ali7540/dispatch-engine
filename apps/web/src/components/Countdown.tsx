// Seconds left until `until`; calls onExpire exactly once at 0 (offer timers, T23 AC1).
// Ticks from the clock, not by counting intervals, so a sleeping tab still shows the right time.
import { useEffect, useRef, useState } from 'react';

export interface CountdownProps {
  until: Date | string;
  onExpire?: () => void;
  /** Injected in tests. */
  now?: () => number;
}

export function Countdown({ until, onExpire, now = Date.now }: CountdownProps) {
  const end = new Date(until).getTime();
  const left = () => Math.max(0, Math.ceil((end - now()) / 1000));
  const [secs, setSecs] = useState(left);
  const fired = useRef(false);
  const expire = useRef(onExpire);
  expire.current = onExpire;

  useEffect(() => {
    fired.current = false;
    const tick = () => {
      const s = left();
      setSecs(s);
      if (s === 0 && !fired.current) {
        fired.current = true;
        expire.current?.();
      }
    };
    tick();
    const id = setInterval(tick, 250);
    return () => clearInterval(id);
    // Re-arm only when the deadline changes (`left` and `now` are stable for one deadline).
  }, [end]);

  const urgent = secs <= 5;
  return (
    <span
      role="timer"
      aria-live={urgent ? 'assertive' : 'off'}
      className={`font-mono font-semibold tabular-nums ${urgent ? 'text-red-600' : 'text-ink'}`}
    >
      {secs}s
    </span>
  );
}
