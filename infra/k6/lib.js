// Shared k6 helpers (T35). Runs against the DEV stack (TESTING §5) with SIM_ENABLED=true. The runner
// (make loadtest) fetches simulator tokens from /dev/sim/tokens once, so k6 makes no logins at all.
import http from 'k6/http';
import { check } from 'k6';
import { randomBytes } from 'k6/crypto';
import { SharedArray } from 'k6/data';

export const API = `${__ENV.API_URL || 'http://localhost:3000'}/api/v1`;
const json = (token) => ({
  headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
});

// City box (CITY_BBOX) shrunk by a margin so jittered pings never leave it.
const BOX = { minLat: 12.87, maxLat: 13.08, minLng: 77.47, maxLng: 77.73 };

export function uuid() {
  const b = new Uint8Array(randomBytes(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/**
 * Tokens written by the runner (make loadtest) to TOKENS_FILE, loaded ONCE and shared read-only by all VUs.
 * Never pass them through setup(): setup data is copied into every VU (10k tokens × hundreds of VUs reached
 * 9 GB on an 8 GB laptop, 2026-12-06).
 */
export const shared = (role) =>
  new SharedArray(role, () => {
    if (!__ENV.TOKENS_FILE) throw new Error('run through `make loadtest` (it writes TOKENS_FILE)');
    return JSON.parse(open(__ENV.TOKENS_FILE))[role];
  });

/** Deterministic spread of riders over the city (golden-ratio sequence). */
export function homeOf(i) {
  const u = (i * 0.6180339887) % 1;
  const v = (i * 0.7548776662) % 1;
  return { lat: BOX.minLat + u * (BOX.maxLat - BOX.minLat), lng: BOX.minLng + v * (BOX.maxLng - BOX.minLng) };
}

/** Puts every rider on shift with one fresh ping (409 = already on shift from an earlier run). */
export function startShifts(riders) {
  for (let i = 0; i < riders.length; i += 200) {
    const batch = riders.slice(i, i + 200);
    http.batch(batch.map((r) => ['POST', `${API}/rider/shift/start`, '{}', json(r.token)]));
    http.batch(
      batch.map((r, k) => {
        const p = homeOf(i + k);
        return [
          'POST',
          `${API}/rider/location`,
          JSON.stringify({ lat: p.lat, lng: p.lng, accuracyM: 10, recordedAt: new Date().toISOString() }),
          json(r.token),
        ];
      }),
    );
  }
}

/** One location ping for rider `idx`, wiggling ±10 m around its home (sane speed for the teleport check). */
export function ping(riders, n) {
  const idx = n % riders.length;
  const home = homeOf(idx);
  const wiggle = (Math.floor(n / riders.length) % 2 ? 1 : -1) * 0.0001;
  const res = http.post(
    `${API}/rider/location`,
    JSON.stringify({ lat: home.lat + wiggle, lng: home.lng, accuracyM: 10, recordedAt: new Date().toISOString() }),
    { ...json(riders[idx].token), tags: { name: 'ping' } },
  );
  check(res, { 'ping 204': (r) => r.status === 204 });
}

/** Menus of the first `count` restaurants (for order bodies). */
export function menus(customer, restaurants) {
  return restaurants.map((r) => {
    const res = http.get(`${API}/restaurants/${r.restaurantId}`, json(customer));
    const m = res.json();
    return {
      id: r.restaurantId,
      token: r.token,
      location: m.location,
      item: (m.menu.find((x) => x.isAvailable) || m.menu[0]).id,
    };
  });
}

/** A customer places an order 1.5 km from the restaurant; the restaurant accepts it (dispatch starts at once). */
export function orderAndAccept(customers, kitchens, n) {
  const c = customers[n % customers.length];
  const k = kitchens[n % kitchens.length];
  const drop = { lat: Math.min(BOX.maxLat, k.location.lat + 0.0135), lng: k.location.lng };
  const placed = http.post(
    `${API}/orders`,
    JSON.stringify({
      restaurantId: k.id,
      items: [{ menuItemId: k.item, quantity: 1 }],
      drop,
      dropAddress: 'Load test',
    }),
    { headers: { ...json(c.token).headers, 'idempotency-key': uuid() }, tags: { name: 'order_create' } },
  );
  check(placed, { 'order 201': (r) => r.status === 201 });
  if (placed.status !== 201) return;
  const accepted = http.post(`${API}/orders/${placed.json('id')}/accept`, JSON.stringify({ prepSec: 300 }), {
    ...json(k.token),
    tags: { name: 'order_accept' },
  });
  check(accepted, { 'accept 200': (r) => r.status === 200 });
}
