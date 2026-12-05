// Simulated people for live mode (SIMULATOR.md §2). Each agent is a small state machine advanced by
// `tick(now)`; the driver calls tick for every agent once per second. All work goes through the public API,
// so the server is exercised exactly as real apps would exercise it (auth, validation, geofences, sockets).
import { randomUUID } from 'node:crypto';
import { DETOUR_FACTOR, haversineM, type LatLng } from '../../../server/src/domain/geo.ts';
import type { SeededRng } from '../../../server/src/lib/clock.ts';
import { trueAcceptProbability } from '../world/model.ts';
import type { Api } from './http.ts';

export interface LiveStats {
  ordersPlaced: number;
  orderErrors: number;
  offersSeen: number;
  offersAccepted: number;
  offersDeclined: number;
  delivered: number;
  apiErrors: number;
  pings: number;
}
export const newStats = (): LiveStats => ({
  ordersPlaced: 0,
  orderErrors: 0,
  offersSeen: 0,
  offersAccepted: 0,
  offersDeclined: 0,
  delivered: 0,
  apiErrors: 0,
  pings: 0,
});

const PING_EVERY_MS = 4_000;
const POLL_EVERY_MS = 2_000;

interface Leg {
  from: LatLng;
  to: LatLng;
  departAt: number;
  arriveAt: number;
}

/** A rider: pings every 4 s, polls for offers every 2 s, walks through pickup and delivery via the API. */
export class RiderAgent {
  private pos: LatLng;
  private leg: Leg | null = null;
  private nextPingAt: number;
  private nextPollAt: number;
  private busy = false; // an API call is in flight
  private task: { orderId: string; step: 'TO_PICKUP' | 'AT_PICKUP' | 'TO_DROP'; pickup: LatLng; drop: LatLng } | null =
    null;
  private readonly baseAccept: number;
  private readonly speedMps: number;

  constructor(
    readonly id: string,
    private readonly api: Api,
    start: LatLng,
    private readonly rng: SeededRng,
    private readonly stats: LiveStats,
    now: number,
  ) {
    this.pos = start;
    this.nextPingAt = now + rng.next() * PING_EVERY_MS;
    this.nextPollAt = now + rng.next() * POLL_EVERY_MS;
    this.baseAccept = 0.6 + 0.35 * rng.next();
    this.speedMps = 4.5 * (0.9 + 0.2 * rng.next());
  }

  async startShift(): Promise<boolean> {
    const res = await this.api.post('/rider/shift/start');
    return res.status === 201 || res.status === 409; // 409 = already on shift from a previous run
  }

  position(now: number): LatLng {
    if (!this.leg) return this.pos;
    const f = Math.min(1, (now - this.leg.departAt) / (this.leg.arriveAt - this.leg.departAt));
    return {
      lat: this.leg.from.lat + (this.leg.to.lat - this.leg.from.lat) * f,
      lng: this.leg.from.lng + (this.leg.to.lng - this.leg.from.lng) * f,
    };
  }

  private goTo(to: LatLng, now: number): void {
    const from = this.position(now);
    const sec = (haversineM(from, to) * DETOUR_FACTOR) / this.speedMps;
    this.leg = { from, to, departAt: now, arriveAt: now + sec * 1000 };
  }

  private arrived(now: number): boolean {
    return !this.leg || now >= this.leg.arriveAt;
  }

  async tick(now: number): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      if (now >= this.nextPingAt) await this.ping(now);
      if (this.task) await this.work(now);
      else if (now >= this.nextPollAt) await this.pollOffer(now);
    } catch {
      this.stats.apiErrors++;
    } finally {
      this.busy = false;
    }
  }

  private async ping(now: number): Promise<void> {
    this.nextPingAt = now + PING_EVERY_MS;
    const p = this.position(now);
    const res = await this.api.post('/rider/location', {
      lat: p.lat,
      lng: p.lng,
      accuracyM: 10,
      recordedAt: new Date(now).toISOString(),
    });
    if (res.status === 204) this.stats.pings++;
    else this.stats.apiErrors++;
    if (this.leg && now >= this.leg.arriveAt) {
      this.pos = this.leg.to;
      this.leg = null;
    }
  }

  private async pollOffer(now: number): Promise<void> {
    this.nextPollAt = now + POLL_EVERY_MS;
    const res = await this.api.get('/rider/offers/current');
    const offer = res.body;
    if (res.status !== 200 || !offer) return;
    this.stats.offersSeen++;
    const pickupKm = (offer.pickupDistanceM ?? 2000) / 1000;
    if (this.rng.next() < 0.03) return; // ignored: it will expire
    if (this.rng.next() < trueAcceptProbability(this.baseAccept, pickupKm, 0)) {
      const acc = await this.api.post(`/rider/offers/${offer.id}/accept`, {}, { 'idempotency-key': randomUUID() });
      if (acc.status !== 200) return;
      this.stats.offersAccepted++;
      await this.loadTask(now);
    } else {
      await this.api.post(`/rider/offers/${offer.id}/decline`, { reason: 'TOO_FAR' });
      this.stats.offersDeclined++;
    }
  }

  private async loadTask(now: number): Promise<void> {
    const res = await this.api.get('/rider/tasks');
    const t = res.body?.items?.[0];
    if (!t) {
      this.task = null;
      return;
    }
    const step = t.nextAction === 'ARRIVE_PICKUP' ? 'TO_PICKUP' : t.nextAction === 'PICK_UP' ? 'AT_PICKUP' : 'TO_DROP';
    this.task = { orderId: t.orderId, step, pickup: t.restaurant.location, drop: t.drop };
    if (step === 'TO_PICKUP') this.goTo(t.restaurant.location, now);
    if (step === 'TO_DROP') this.goTo(t.drop, now);
  }

  /** Geofenced steps need a fresh ping at the destination first, so each step pings before calling the API. */
  private async work(now: number): Promise<void> {
    const t = this.task!;
    if (!this.arrived(now)) return;
    await this.ping(now);
    if (t.step === 'TO_PICKUP') {
      const res = await this.api.post(`/orders/${t.orderId}/arrived-pickup`);
      if (res.status === 200) t.step = 'AT_PICKUP';
      else await this.loadTask(now); // cancelled/reassigned: resync with the server
    } else if (t.step === 'AT_PICKUP') {
      const res = await this.api.post(`/orders/${t.orderId}/picked-up`);
      if (res.status === 200) {
        t.step = 'TO_DROP';
        this.goTo(t.drop, now);
      } else if (res.status !== 409 && res.status !== 422) await this.loadTask(now); // 409/422: food not ready yet, wait
    } else {
      const res = await this.api.post(`/orders/${t.orderId}/delivered`);
      if (res.status === 200) this.stats.delivered++;
      await this.loadTask(now); // next batched order, if any
    }
  }
}

/** A restaurant: accepts new orders after 5–60 s and marks them ready after the (noisy) prep time. */
export class RestaurantAgent {
  private nextPollAt: number;
  private pending = new Map<string, { acceptAt?: number; readyAt?: number }>();
  private busy = false;

  constructor(
    private readonly api: Api,
    private readonly rng: SeededRng,
    private readonly stats: LiveStats,
    now: number,
  ) {
    this.nextPollAt = now + rng.next() * 5_000;
  }

  async tick(now: number): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      if (now >= this.nextPollAt) {
        this.nextPollAt = now + 5_000;
        const res = await this.api.get('/restaurant/me/orders?status=PLACED');
        for (const o of res.body?.items ?? [])
          if (!this.pending.has(o.id)) this.pending.set(o.id, { acceptAt: now + (5 + 55 * this.rng.next()) * 1000 });
      }
      for (const [id, p] of this.pending) {
        if (p.acceptAt !== undefined && now >= p.acceptAt) {
          const prepSec = 60 * (8 + Math.floor(this.rng.next() * 17));
          const res = await this.api.post(`/orders/${id}/accept`, { prepSec });
          if (res.status !== 200) {
            this.pending.delete(id);
            continue;
          }
          this.pending.set(id, { readyAt: now + prepSec * 1000 * Math.exp(0.15 * gauss(this.rng)) });
        } else if (p.readyAt !== undefined && now >= p.readyAt) {
          await this.api.post(`/orders/${id}/ready`);
          this.pending.delete(id);
        }
      }
    } catch {
      this.stats.apiErrors++;
    } finally {
      this.busy = false;
    }
  }
}

function gauss(rng: SeededRng): number {
  return Math.sqrt(-2 * Math.log(Math.max(1e-12, rng.next()))) * Math.cos(2 * Math.PI * rng.next());
}

export interface MenuInfo {
  restaurantId: string;
  location: LatLng;
  itemIds: string[];
}

/** Places one order for a random customer at a random restaurant, delivering within ~6 km. */
export async function placeOrder(customer: Api, menu: MenuInfo, rng: SeededRng, stats: LiveStats): Promise<void> {
  const r = 4000 * Math.sqrt(rng.next());
  const a = 2 * Math.PI * rng.next();
  const drop = {
    lat: menu.location.lat + (r * Math.cos(a)) / 111_320,
    lng: menu.location.lng + (r * Math.sin(a)) / (111_320 * Math.cos((menu.location.lat * Math.PI) / 180)),
  };
  const res = await customer.post(
    '/orders',
    {
      restaurantId: menu.restaurantId,
      items: [
        {
          menuItemId: menu.itemIds[Math.floor(rng.next() * menu.itemIds.length)]!,
          quantity: 1 + Math.floor(rng.next() * 2),
        },
      ],
      drop,
      dropAddress: 'Simulated customer address',
    },
    { 'idempotency-key': randomUUID() },
  );
  if (res.status === 201) stats.ordersPlaced++;
  else stats.orderErrors++;
}
