// T03 acceptance tests: contracts match docs/API.md and reject unexpected input.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { CreateOrderRequest, ERROR_CODES, ERROR_HTTP_STATUS, LocationPing, RegisterRequest } from '../src/index.ts';

const apiDoc = readFileSync(fileURLToPath(new URL('../../../docs/API.md', import.meta.url)), 'utf8');

/** Parses the "Error codes" table in docs/API.md into {code: status}. */
function errorTableFromDocs(): Record<string, number> {
  const section = apiDoc.split('### 1.3 Error codes')[1]?.split('###')[0] ?? '';
  const rows = [...section.matchAll(/^\| ([A-Z_]+) \| (\d{3}) \|/gm)];
  return Object.fromEntries(rows.map((m) => [m[1], Number(m[2])]));
}

const validOrder = {
  restaurantId: '0193a000-0000-7000-8000-000000000201',
  items: [{ menuItemId: '0193a000-0000-7000-8000-000000000301', quantity: 2 }],
  drop: { lat: 12.93, lng: 77.62 },
  dropAddress: '12 Test Road',
};

describe('contracts', () => {
  it('error codes and HTTP statuses equal the API.md table', () => {
    const fromDocs = errorTableFromDocs();
    expect(Object.keys(fromDocs).length).toBeGreaterThan(10);
    expect(fromDocs).toEqual({ ...ERROR_HTTP_STATUS });
    expect(ERROR_CODES.length).toBe(Object.keys(fromDocs).length);
  });

  it('CreateOrderRequest accepts a valid order', () => {
    expect(CreateOrderRequest.safeParse(validOrder).success).toBe(true);
  });

  it('CreateOrderRequest rejects unknown keys (client cannot send prices)', () => {
    const r = CreateOrderRequest.safeParse({ ...validOrder, itemsTotalPaise: 1 });
    expect(r.success).toBe(false);
  });

  it('CreateOrderRequest rejects quantity 0 and empty items', () => {
    expect(CreateOrderRequest.safeParse({ ...validOrder, items: [] }).success).toBe(false);
    expect(
      CreateOrderRequest.safeParse({ ...validOrder, items: [{ menuItemId: validOrder.restaurantId, quantity: 0 }] })
        .success,
    ).toBe(false);
  });

  it('RegisterRequest enforces password length >= 10', () => {
    expect(RegisterRequest.safeParse({ email: 'a@b.co', password: 'short', name: 'A' }).success).toBe(false);
    expect(RegisterRequest.safeParse({ email: 'a@b.co', password: 'long-enough-pw', name: 'A' }).success).toBe(true);
  });

  it('LocationPing requires an ISO timestamp with offset', () => {
    const base = { lat: 12.9, lng: 77.6, accuracyM: 10 };
    expect(LocationPing.safeParse({ ...base, recordedAt: '2026-12-01T12:00:00Z' }).success).toBe(true);
    expect(LocationPing.safeParse({ ...base, recordedAt: 'yesterday' }).success).toBe(false);
  });
});
