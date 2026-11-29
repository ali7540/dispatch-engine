// T12: every location rejection reason + boundary values (DISPATCH_ENGINE §10).
import { describe, expect, it } from 'vitest';
import { validatePing, MAX_ACCURACY_M } from '../../src/domain/location-validation.ts';

const bbox = { minLng: 77.45, minLat: 12.85, maxLng: 77.75, maxLat: 13.1 };
const now = new Date('2026-12-01T12:00:00Z');
const at = (msAgo: number) => new Date(now.getTime() - msAgo);
const base = { lat: 12.97, lng: 77.6, accuracyM: 10, recordedAt: at(1000) };
const reason = (r: ReturnType<typeof validatePing>) => (r.ok ? 'OK' : r.error);

describe('validatePing', () => {
  it('accepts a normal ping', () => {
    expect(reason(validatePing(base, null, now, bbox))).toBe('OK');
  });
  it('OUT_OF_BOUNDS', () => {
    expect(reason(validatePing({ ...base, lat: 19.07, lng: 72.87 }, null, now, bbox))).toBe('OUT_OF_BOUNDS');
  });
  it('LOW_ACCURACY above 100 m (100 m itself is fine)', () => {
    expect(reason(validatePing({ ...base, accuracyM: MAX_ACCURACY_M }, null, now, bbox))).toBe('OK');
    expect(reason(validatePing({ ...base, accuracyM: 101 }, null, now, bbox))).toBe('LOW_ACCURACY');
  });
  it('FUTURE_TIMESTAMP beyond 5 s of clock skew', () => {
    expect(reason(validatePing({ ...base, recordedAt: at(-5000) }, null, now, bbox))).toBe('OK');
    expect(reason(validatePing({ ...base, recordedAt: at(-5001) }, null, now, bbox))).toBe('FUTURE_TIMESTAMP');
  });
  it('TOO_OLD beyond 30 s', () => {
    expect(reason(validatePing({ ...base, recordedAt: at(30_000) }, null, now, bbox))).toBe('OK');
    expect(reason(validatePing({ ...base, recordedAt: at(30_001) }, null, now, bbox))).toBe('TOO_OLD');
  });
  it('OUT_OF_ORDER when not newer than the previous ping', () => {
    const prev = { lat: 12.97, lng: 77.6, recordedAt: base.recordedAt };
    expect(reason(validatePing(base, prev, now, bbox))).toBe('OUT_OF_ORDER');
  });
  it('TELEPORT above 120 km/h implied speed', () => {
    // ~1.11 km north in 4 s ≈ 1000 km/h
    const prev = { lat: 12.96, lng: 77.6, recordedAt: at(5000) };
    expect(reason(validatePing(base, prev, now, bbox))).toBe('TELEPORT');
  });
  it('normal movement is accepted (≈ 40 m in 4 s = 36 km/h)', () => {
    const prev = { lat: 12.97 - 0.00036, lng: 77.6, recordedAt: at(5000) };
    expect(reason(validatePing(base, prev, now, bbox))).toBe('OK');
  });
});
