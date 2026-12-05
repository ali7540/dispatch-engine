// Display helpers. Money is stored in paise (integers) everywhere; only the UI converts to rupees.
const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 });

export const formatPaise = (paise: number): string => inr.format(paise / 100);

export const formatTime = (iso: string | Date): string =>
  new Date(iso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' });

export function formatDuration(totalSec: number): string {
  const s = Math.max(0, Math.round(totalSec));
  const m = Math.floor(s / 60);
  return m > 0 ? `${m} min ${s % 60 ? `${s % 60} s` : ''}`.trim() : `${s} s`;
}

export const formatDistance = (m: number): string => (m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m)} m`);

/** "ASSIGNED" → "Assigned", "AT_PICKUP" → "At pickup". */
export const humanize = (s: string): string => s.charAt(0) + s.slice(1).toLowerCase().replaceAll('_', ' ');
