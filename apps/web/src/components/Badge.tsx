// Status badge: colour AND text, so colour is never the only signal (accessibility rule).
import type { ReactNode } from 'react';
import { humanize } from '../lib/format.ts';

type Tone = 'neutral' | 'info' | 'progress' | 'success' | 'warning' | 'danger';

const TONES: Record<Tone, string> = {
  neutral: 'bg-stone-100 text-stone-700',
  info: 'bg-sky-100 text-sky-800',
  progress: 'bg-amber-100 text-amber-800',
  success: 'bg-emerald-100 text-emerald-800',
  warning: 'bg-orange-100 text-orange-800',
  danger: 'bg-red-100 text-red-800',
};

/** Order / offer / rider statuses → tone. Unknown statuses fall back to neutral. */
const STATUS_TONE: Record<string, Tone> = {
  PLACED: 'info',
  ACCEPTED: 'info',
  DISPATCHING: 'progress',
  ASSIGNED: 'progress',
  AT_PICKUP: 'progress',
  PICKED_UP: 'progress',
  DELIVERED: 'success',
  UNASSIGNABLE: 'danger',
  CANCELLED: 'neutral',
  REJECTED: 'danger',
  PENDING: 'progress',
  EXPIRED: 'neutral',
  DECLINED: 'neutral',
  IDLE: 'success',
  RESERVED: 'progress',
  BUSY: 'warning',
  OFFLINE: 'neutral',
};

export function Badge({ status, tone, children }: { status?: string; tone?: Tone; children?: ReactNode }) {
  const t = tone ?? (status ? (STATUS_TONE[status] ?? 'neutral') : 'neutral');
  return (
    <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ${TONES[t]}`}>
      {children ?? (status ? humanize(status) : null)}
    </span>
  );
}
