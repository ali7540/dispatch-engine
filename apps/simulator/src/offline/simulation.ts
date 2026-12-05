// Offline discrete-event simulation (FR-SIM-3, ADR-0011).
// Uses the SAME pure dispatch code as the server (filter, scoring, timing, batching) with an
// in-memory grid instead of Redis, and a virtual clock — so NEAREST vs SMART comparisons are fair,
// fast (simulated hours in seconds) and reproducible (same seed ⇒ identical results).
import type { DispatchStrategy } from '@de/shared';
import {
  DEFAULT_WEIGHTS,
  MAX_ATTEMPTS,
  MAX_AUTO_RETRIES,
  OFFER_TTL_SEC,
  RADII_M,
  MIN_CANDIDATES,
  MAX_CANDIDATES_PER_RADIUS,
  AUTO_RETRY_SEC,
  NO_CANDIDATE_RETRY_SEC,
  type Weights,
} from '../../../server/src/domain/dispatch/config.ts';
import { filterCandidates } from '../../../server/src/domain/dispatch/candidates.ts';
import {
  acceptanceProbability,
  heuristicEtaSec,
  istHourOf,
  speedFor,
} from '../../../server/src/domain/dispatch/estimates.ts';
import { rankCandidates } from '../../../server/src/domain/dispatch/scoring.ts';
import { batchRejection } from '../../../server/src/domain/dispatch/batching.ts';
import type { RiderCandidate } from '../../../server/src/domain/dispatch/types.ts';
import { computeDispatchAt, computePromisedAt } from '../../../server/src/domain/dispatch-timing.ts';
import { DETOUR_FACTOR, haversineM, inBBox, type LatLng } from '../../../server/src/domain/geo.ts';
import { riderPayoutPaise, roadKm } from '../../../server/src/domain/pricing.ts';
import { SeededRng } from '../../../server/src/lib/clock.ts';
import { BLR_BBOX, buildWorld, type SeedRestaurant, type SeedZone } from '../../../server/src/db/seed/world.ts';
import { EventQueue } from './event-queue.ts';
import { GridIndex } from './grid-index.ts';
import type { Scenario } from '../world/scenarios.ts';
import {
  demandCurve,
  gaussian,
  localHourOf,
  localToEpochMs,
  logNormal,
  pointNear,
  trueAcceptProbability,
  trueSpeedMps,
  trueTravelSec,
} from '../world/model.ts';

export interface SimOptions {
  scenario: Scenario;
  strategy: DispatchStrategy;
  seed: number;
  batching?: boolean;
  weights?: Weights;
  /** SMART only: expected rider→restaurant time used to time dispatch (server default 420 s). */
  expectedPickupEtaSec?: number;
  /** Seed for the city and the rider fleet (default: `seed`). Same value on every day of a history run =
   *  the same riders with the same personal speeds, as in a real fleet (ML training data, T31). */
  fleetSeed?: number;
  /** Shifts the whole run by this many days (history runs: real dates and weekdays). */
  dayOffset?: number;
  /** Optional observers for training-data export (`make sim-history`). They never change the run. */
  recorder?: SimRecorder;
}

export interface PickupLeg {
  orderId: string;
  riderId: string;
  zoneId: string;
  from: LatLng;
  to: LatLng;
  assignedAt: number;
  arriveAt: number;
}

export interface SimRecorder {
  pickupLeg?(leg: PickupLeg): void;
  orderPlaced?(o: { orderId: string; zoneId: string; placedAt: number }): void;
}

type OrderState =
  'PLACED' | 'ACCEPTED' | 'DISPATCHING' | 'UNASSIGNABLE' | 'ASSIGNED' | 'AT_PICKUP' | 'PICKED_UP' | 'DELIVERED';

interface SimOrder {
  id: string;
  restaurant: SeedRestaurant;
  pickup: LatLng;
  drop: LatLng;
  placedAt: number;
  measured: boolean;
  status: OrderState;
  plannedPrepSec: number;
  prepFactor: number; // actual prep = planned × this (unknown to the dispatcher)
  acceptedAt?: number;
  readyAtEst?: number;
  foodReadyAt?: number;
  promisedAt?: number;
  attempts: number;
  autoRetries: number;
  everUnassignable: boolean;
  excluded: string[];
  offerRiderId: string | null;
  offersSent: number;
  riderId?: string;
  isBatch: boolean;
  assignedAt?: number;
  arrivePickupAt?: number;
  pickupStartAt?: number;
  pickedUpAt?: number;
  deliveredAt?: number;
}

interface SimRider {
  id: string;
  homeZone: SeedZone;
  speedFactor: number;
  baseAccept: number;
  ignoreRate: number;
  pos: LatLng; // true position at `posAt` (or at the start of the current move)
  move: { from: LatLng; to: LatLng; departAt: number; arriveAt: number } | null;
  lastPingAt: number;
  status: 'IDLE' | 'RESERVED' | 'BUSY';
  orders: string[]; // active order ids
  pendingOffer: string | null;
  atRestaurant: string | null; // restaurant id while waiting for food
  idleSince: number;
  offers: number;
  accepts: number;
  busySince: number | null;
  busyMs: number;
}

type Ev =
  | { t: number; type: 'ORDER_PLACED' }
  | { t: number; type: 'RESTAURANT_ACCEPT'; orderId: string }
  | { t: number; type: 'FOOD_READY'; orderId: string }
  | { t: number; type: 'DISPATCH_TRIGGER'; orderId: string }
  | { t: number; type: 'DISPATCH_ATTEMPT'; orderId: string; autoRetry?: boolean }
  | { t: number; type: 'OFFER_RESPONSE'; orderId: string; riderId: string; accept: boolean }
  | { t: number; type: 'OFFER_EXPIRE'; orderId: string; riderId: string }
  | { t: number; type: 'ARRIVE_PICKUP'; riderId: string; restaurantId: string }
  | { t: number; type: 'PICKUP_DONE'; riderId: string; orderIds: string[] }
  | { t: number; type: 'ARRIVE_DROP'; riderId: string; orderId: string }
  | { t: number; type: 'GPS_TICK' };

export interface SimMetrics {
  ordersMeasured: number;
  delivered: number;
  everUnassignable: number;
  notDelivered: number;
  deliveryP50Min: number;
  deliveryP90Min: number;
  deliveryMeanMin: number;
  /** Delivered after the promised time, as % of delivered orders. */
  latePct: number;
  /** Late OR never delivered, as % of all measured orders — the headline number (no survivorship bias). */
  failedPct: number;
  avgRiderWaitSec: number;
  avgFoodWaitSec: number;
  offerAcceptance: number;
  offersPerOrder: number;
  utilizationPct: number;
  batchedPct: number;
}

export interface SimResult {
  scenario: string;
  strategy: DispatchStrategy;
  seed: number;
  batching: boolean;
  metrics: SimMetrics;
  invariantViolations: string[];
  events: number;
  wallMs: number;
}

const PICKUP_HANDLING_MS = 60_000;
const GPS_TICK_MS = 4_000;
const DROP_RADIUS_M = 6_000;

function pct(xs: number[], p: number): number {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const i = (p / 100) * (s.length - 1);
  return s[Math.floor(i)]! + (s[Math.ceil(i)]! - s[Math.floor(i)]!) * (i - Math.floor(i));
}
const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
const r2 = (x: number) => Math.round(x * 100) / 100;

export function runSimulation(opts: SimOptions): SimResult {
  const wallStart = performance.now();
  const { scenario, strategy } = opts;
  const batching = opts.batching ?? false;
  const weights = opts.weights ?? DEFAULT_WEIGHTS;
  // Independent random streams: demand and setup are identical for every strategy with the same seed,
  // so NEAREST vs SMART see exactly the same orders and riders (a paired comparison).
  const demandRng = new SeededRng(opts.seed * 7919 + 1);
  const fleetSeed = opts.fleetSeed ?? opts.seed;
  const setupRng = new SeededRng(fleetSeed * 7919 + 2);
  const rng = new SeededRng(opts.seed * 7919 + 3); // rider behaviour + travel noise
  const world = buildWorld({ seed: fleetSeed, riders: scenario.riders });
  const dayMs = (opts.dayOffset ?? 0) * 86_400_000;
  const at = (hhmm: string) => localToEpochMs(hhmm) + dayMs;
  const zoneById = new Map(world.zones.map((z) => [z.id, z]));
  const queue = new EventQueue<Ev>();
  const grid = new GridIndex();
  const orders = new Map<string, SimOrder>();
  const riders = new Map<string, SimRider>();
  const violations: string[] = [];

  const start = at(scenario.startLocal);
  const end = start + scenario.durationMin * 60_000;
  const measureFrom = start + scenario.warmupMin * 60_000;
  const hardStop = end + 90 * 60_000;
  let now = start;
  let orderSeq = 0;
  let openOrders = 0; // placed and not yet finished (delivered or given up)
  let events = 0;

  // ---------- setup ----------
  for (const r of world.riders) {
    const zone = zoneById.get(r.homeZoneId)!;
    const sw = zone.ring[0]!;
    const ne = zone.ring[2]!;
    const pos = {
      lat: sw.lat + setupRng.next() * (ne.lat - sw.lat),
      lng: sw.lng + setupRng.next() * (ne.lng - sw.lng),
    };
    riders.set(r.id, {
      id: r.id,
      homeZone: zone,
      speedFactor: Math.max(0.6, gaussian(setupRng, 1, 0.1)),
      baseAccept: 0.6 + 0.35 * setupRng.next(),
      ignoreRate: 0.03,
      pos,
      move: null,
      lastPingAt: start,
      status: 'IDLE',
      orders: [],
      pendingOffer: null,
      atRestaurant: null,
      idleSince: start - Math.floor(setupRng.next() * 20) * 60_000,
      offers: 0,
      accepts: 0,
      busySince: null,
      busyMs: 0,
    });
    grid.upsert(r.id, pos);
  }
  // Restaurant popularity is skewed (a few popular kitchens get most orders), Zipf-like: weight ∝ 1/rank^0.7.
  // Ranks are a seeded shuffle so popular kitchens are spread over the city, not clustered in one zone.
  const byPopularity = [...world.restaurants];
  const shuffleRng = new SeededRng(opts.seed * 7919 + 4);
  for (let i = byPopularity.length - 1; i > 0; i--) {
    const j = Math.floor(shuffleRng.next() * (i + 1));
    [byPopularity[i], byPopularity[j]] = [byPopularity[j]!, byPopularity[i]!];
  }
  const cumulative: number[] = [];
  byPopularity.reduce((acc, _r, i) => {
    cumulative.push(acc + 1 / (i + 1) ** 0.7);
    return cumulative[i]!;
  }, 0);
  const pickRestaurant = (u: number): SeedRestaurant => {
    const x = u * cumulative[cumulative.length - 1]!;
    let lo = 0;
    let hi = cumulative.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (cumulative[mid]! < x) lo = mid + 1;
      else hi = mid;
    }
    return byPopularity[lo]!;
  };
  queue.push({ t: start, type: 'ORDER_PLACED' });
  queue.push({ t: start, type: 'GPS_TICK' });

  // ---------- helpers ----------
  const positionAt = (rd: SimRider, t: number): LatLng => {
    if (!rd.move) return rd.pos;
    const f = Math.min(1, Math.max(0, (t - rd.move.departAt) / (rd.move.arriveAt - rd.move.departAt)));
    return {
      lat: rd.move.from.lat + (rd.move.to.lat - rd.move.from.lat) * f,
      lng: rd.move.from.lng + (rd.move.to.lng - rd.move.from.lng) * f,
    };
  };
  const speedNow = () => trueSpeedMps(localHourOf(now)) * scenario.speedMultiplier;
  const outageZone = scenario.gpsOutage ? world.zones[scenario.gpsOutage.zoneIndex] : undefined;
  const inOutage = (p: LatLng, t: number): boolean => {
    if (!scenario.gpsOutage || !outageZone) return false;
    const from = at(scenario.gpsOutage.fromLocal);
    const to = at(scenario.gpsOutage.toLocal);
    if (t < from || t >= to) return false;
    const [sw, , ne] = [outageZone.ring[0]!, outageZone.ring[1]!, outageZone.ring[2]!];
    return inBBox(p, { minLat: sw.lat, minLng: sw.lng, maxLat: ne.lat, maxLng: ne.lng });
  };
  const travel = (rd: SimRider, to: LatLng): number => {
    const from = positionAt(rd, now);
    const sec = trueTravelSec(rng, from, to, speedNow(), rd.speedFactor);
    rd.pos = from;
    rd.move = { from, to, departAt: now, arriveAt: now + sec * 1000 };
    return now + sec * 1000;
  };
  const setBusy = (rd: SimRider) => {
    if (rd.orders.length > 0 && rd.busySince === null) rd.busySince = now;
    if (rd.orders.length === 0 && rd.busySince !== null) {
      rd.busyMs += now - Math.max(rd.busySince, measureFrom);
      rd.busySince = null;
    }
  };
  const restingStatus = (rd: SimRider): SimRider['status'] => (rd.orders.length > 0 ? 'BUSY' : 'IDLE');
  const check = (cond: boolean, msg: string) => {
    if (!cond && violations.length < 20) violations.push(`${new Date(now).toISOString()} ${msg}`);
  };
  const readyAtOf = (o: SimOrder) => o.foodReadyAt ?? o.readyAtEst ?? o.placedAt;

  /** Seconds until a busy rider reaches their current restaurant (0 if already there). */
  function batchRemainingSec(rd: SimRider, o: SimOrder): number | null {
    if (!batching || rd.orders.length !== 1 || rd.pendingOffer) return null;
    const cur = orders.get(rd.orders[0]!)!;
    const rejection = batchRejection(
      [
        {
          restaurantId: cur.restaurant.id,
          pickup: cur.pickup,
          drop: cur.drop,
          readyAt: new Date(readyAtOf(cur)),
          pickedUp: cur.pickupStartAt !== undefined,
        },
      ], // handover already under way counts as picked up
      { restaurantId: o.restaurant.id, pickup: o.pickup, drop: o.drop, readyAt: new Date(readyAtOf(o)) },
      2,
    );
    if (rejection) return null;
    if (rd.atRestaurant === cur.restaurant.id) return 0;
    return rd.move ? Math.max(0, Math.round((rd.move.arriveAt - now) / 1000)) : null;
  }

  function candidatesFor(o: SimOrder, radiusM: number): RiderCandidate[] {
    const ids = grid.search(o.pickup, radiusM, MAX_CANDIDATES_PER_RADIUS);
    return ids.map((id) => {
      const rd = riders.get(id)!;
      return {
        riderId: id,
        position: grid.position(id)!, // what the dispatcher knows: the last GPS ping
        gpsAgeSec: Math.round((now - rd.lastPingAt) / 1000),
        status: rd.status,
        activeOrders: rd.orders.length,
        maxBatch: 2,
        hasPendingOffer: rd.pendingOffer !== null,
        suspended: false,
        acceptanceRate7d: rd.offers > 0 ? rd.accepts / rd.offers : null,
        idleMinutes: rd.orders.length === 0 ? Math.floor((now - rd.idleSince) / 60_000) : 0,
        batchRemainingSec: rd.status === 'BUSY' ? batchRemainingSec(rd, o) : null,
      };
    });
  }

  function attempt(o: SimOrder): void {
    if (o.status !== 'DISPATCHING' || o.offerRiderId) return;
    if (o.attempts >= MAX_ATTEMPTS) {
      o.status = 'UNASSIGNABLE';
      o.everUnassignable = true;
      if (o.autoRetries < MAX_AUTO_RETRIES)
        queue.push({ t: now + AUTO_RETRY_SEC * 1000, type: 'DISPATCH_ATTEMPT', orderId: o.id, autoRetry: true });
      else openOrders--; // given up: ops would handle it by hand
      return;
    }
    const target = {
      orderId: o.id,
      pickup: o.pickup,
      drop: o.drop,
      readyAt: new Date(readyAtOf(o)),
      excludedRiderIds: o.excluded,
    };
    let eligible: RiderCandidate[] = [];
    for (const radius of RADII_M) {
      eligible = filterCandidates(candidatesFor(o, radius), target);
      if (eligible.length >= MIN_CANDIDATES) break;
    }
    o.attempts++;
    const dropKm = roadKm(o.pickup, o.drop);
    const speed = speedFor(istHourOf(new Date(now)));
    const ranked = rankCandidates(strategy, eligible, target, new Date(now), weights, (c) => {
      const rd = riders.get(c.riderId)!;
      return {
        etaPickupSec: heuristicEtaSec(c.position, o.pickup, speed),
        pAccept: acceptanceProbability({
          rate7d: c.acceptanceRate7d,
          offers7d: rd.offers,
          pickupKm: (haversineM(c.position, o.pickup) * DETOUR_FACTOR) / 1000,
          payoutPaise: riderPayoutPaise(0, dropKm),
        }),
      };
    });
    const best = ranked[0];
    if (!best) {
      queue.push({ t: now + NO_CANDIDATE_RETRY_SEC * 1000, type: 'DISPATCH_ATTEMPT', orderId: o.id });
      return;
    }
    const rd = riders.get(best.riderId)!;
    check(rd.pendingOffer === null, `INV-2 rider ${rd.id} got a second pending offer`);
    check(rd.orders.length < 2, `INV-2 rider ${rd.id} offered beyond capacity`);
    rd.pendingOffer = o.id;
    rd.status = 'RESERVED';
    o.offerRiderId = rd.id;
    o.offersSent++;
    o.isBatch = best.isBatch;
    // How the (simulated) human responds — the dispatcher never sees these probabilities.
    if (rng.next() < rd.ignoreRate) {
      queue.push({ t: now + OFFER_TTL_SEC * 1000, type: 'OFFER_EXPIRE', orderId: o.id, riderId: rd.id });
    } else {
      const pickupKm = (haversineM(positionAt(rd, now), o.pickup) * DETOUR_FACTOR) / 1000;
      const accept = rng.next() < trueAcceptProbability(rd.baseAccept, pickupKm, scenario.acceptanceDelta);
      queue.push({
        t: now + (2 + rng.next() * 8) * 1000,
        type: 'OFFER_RESPONSE',
        orderId: o.id,
        riderId: rd.id,
        accept,
      });
    }
  }

  function closeOffer(o: SimOrder, rd: SimRider, accepted: boolean): void {
    rd.offers++;
    rd.pendingOffer = null;
    o.offerRiderId = null;
    if (accepted) {
      rd.accepts++;
      rd.orders.push(o.id);
      rd.status = 'BUSY';
      setBusy(rd);
      o.status = 'ASSIGNED';
      o.riderId = rd.id;
      o.assignedAt = now;
      check(rd.orders.length <= 2, `INV-2 rider ${rd.id} has ${rd.orders.length} orders`);
      if (rd.atRestaurant === o.restaurant.id) {
        o.status = 'AT_PICKUP';
        o.arrivePickupAt = now;
        tryPickup(rd);
      } else if (!(rd.move && rd.orders.length > 1)) {
        // Idle rider (or a batch whose rider is already heading there): go to the restaurant.
        const arrive = travel(rd, o.pickup);
        queue.push({ t: arrive, type: 'ARRIVE_PICKUP', riderId: rd.id, restaurantId: o.restaurant.id });
        // A clean rider→restaurant leg (rider was not heading elsewhere): training data for the ETA model.
        if (rd.orders.length === 1)
          opts.recorder?.pickupLeg?.({
            orderId: o.id,
            riderId: rd.id,
            zoneId: o.restaurant.zoneId,
            from: rd.move!.from,
            to: o.pickup,
            assignedAt: now,
            arriveAt: arrive,
          });
      }
    } else {
      rd.status = restingStatus(rd);
      o.excluded.push(rd.id);
      attempt(o);
    }
  }

  function tryPickup(rd: SimRider): void {
    const waiting = rd.orders.map((id) => orders.get(id)!).filter((o) => o.status === 'AT_PICKUP');
    if (waiting.length === 0 || waiting.some((o) => o.foodReadyAt === undefined || o.foodReadyAt > now)) return;
    for (const o of waiting) o.pickupStartAt = now;
    queue.push({
      t: now + PICKUP_HANDLING_MS,
      type: 'PICKUP_DONE',
      riderId: rd.id,
      orderIds: waiting.map((o) => o.id),
    });
  }

  function nextDrop(rd: SimRider): void {
    const remaining = rd.orders.map((id) => orders.get(id)!).filter((o) => o.status === 'PICKED_UP');
    if (remaining.length === 0) return;
    const here = positionAt(rd, now);
    remaining.sort((a, b) => haversineM(here, a.drop) - haversineM(here, b.drop));
    const o = remaining[0]!;
    const arrive = travel(rd, o.drop);
    queue.push({ t: arrive, type: 'ARRIVE_DROP', riderId: rd.id, orderId: o.id });
  }

  // ---------- event loop ----------
  while (queue.size > 0) {
    const ev = queue.pop()!;
    if (ev.t > hardStop) break;
    now = ev.t;
    events++;
    switch (ev.type) {
      case 'ORDER_PLACED': {
        if (now >= end) break;
        const spike =
          scenario.spike && now >= at(scenario.spike.fromLocal) && now < at(scenario.spike.toLocal)
            ? scenario.spike.multiplier
            : 1;
        const perMs = (scenario.baseOrdersPerHour * demandCurve(localHourOf(now)) * spike) / 3_600_000;
        const restaurant = pickRestaurant(demandRng.next());
        const id = `o${++orderSeq}`;
        openOrders++;
        opts.recorder?.orderPlaced?.({ orderId: id, zoneId: restaurant.zoneId, placedAt: now });
        orders.set(id, {
          id,
          restaurant,
          pickup: restaurant.location,
          drop: pointNear(demandRng, restaurant.location, DROP_RADIUS_M, BLR_BBOX),
          placedAt: now,
          measured: now >= measureFrom,
          status: 'PLACED',
          plannedPrepSec: restaurant.prepSec,
          prepFactor: logNormal(demandRng, 1, 0.15),
          attempts: 0,
          autoRetries: 0,
          everUnassignable: false,
          excluded: [],
          offerRiderId: null,
          offersSent: 0,
          isBatch: false,
        });
        queue.push({ t: now + (5 + demandRng.next() * 55) * 1000, type: 'RESTAURANT_ACCEPT', orderId: id });
        queue.push({ t: now - Math.log(Math.max(1e-12, demandRng.next())) / perMs, type: 'ORDER_PLACED' });
        break;
      }
      case 'RESTAURANT_ACCEPT': {
        const o = orders.get(ev.orderId)!;
        o.status = 'ACCEPTED';
        o.acceptedAt = now;
        o.readyAtEst = now + o.plannedPrepSec * 1000;
        o.promisedAt = computePromisedAt(
          new Date(o.readyAtEst),
          o.pickup,
          o.drop,
          speedFor(istHourOf(new Date(o.readyAtEst))),
        ).getTime();
        const actualPrep = o.plannedPrepSec * o.prepFactor;
        queue.push({ t: now + actualPrep * 1000, type: 'FOOD_READY', orderId: o.id });
        const at = computeDispatchAt({
          now: new Date(now),
          acceptedAt: new Date(now),
          prepSec: o.plannedPrepSec,
          strategy,
          ...(opts.expectedPickupEtaSec !== undefined ? { expectedPickupEtaSec: opts.expectedPickupEtaSec } : {}),
        });
        queue.push({ t: at.getTime(), type: 'DISPATCH_TRIGGER', orderId: o.id });
        break;
      }
      case 'FOOD_READY': {
        const o = orders.get(ev.orderId)!;
        o.foodReadyAt = now;
        if (o.status === 'AT_PICKUP' && o.riderId) tryPickup(riders.get(o.riderId)!);
        break;
      }
      case 'DISPATCH_TRIGGER': {
        const o = orders.get(ev.orderId)!;
        if (o.status !== 'ACCEPTED') break;
        o.status = 'DISPATCHING';
        attempt(o);
        break;
      }
      case 'DISPATCH_ATTEMPT': {
        const o = orders.get(ev.orderId)!;
        if (ev.autoRetry && o.status === 'UNASSIGNABLE') {
          o.status = 'DISPATCHING';
          o.attempts = 0;
          o.autoRetries++;
        }
        attempt(o);
        break;
      }
      case 'OFFER_RESPONSE': {
        const o = orders.get(ev.orderId)!;
        const rd = riders.get(ev.riderId)!;
        if (o.offerRiderId !== rd.id) break;
        closeOffer(o, rd, ev.accept);
        break;
      }
      case 'OFFER_EXPIRE': {
        const o = orders.get(ev.orderId)!;
        const rd = riders.get(ev.riderId)!;
        if (o.offerRiderId !== rd.id) break;
        closeOffer(o, rd, false);
        break;
      }
      case 'ARRIVE_PICKUP': {
        const rd = riders.get(ev.riderId)!;
        rd.pos = positionAt(rd, now);
        rd.move = null;
        rd.atRestaurant = ev.restaurantId;
        for (const id of rd.orders) {
          const o = orders.get(id)!;
          if (o.status === 'ASSIGNED' && o.restaurant.id === ev.restaurantId) {
            o.status = 'AT_PICKUP';
            o.arrivePickupAt = now;
          }
        }
        tryPickup(rd);
        break;
      }
      case 'PICKUP_DONE': {
        const rd = riders.get(ev.riderId)!;
        for (const id of ev.orderIds) {
          const o = orders.get(id)!;
          check(o.foodReadyAt !== undefined && o.foodReadyAt <= now, `INV-7 order ${id} picked up before food ready`);
          o.status = 'PICKED_UP';
          o.pickedUpAt = now;
        }
        rd.atRestaurant = null;
        nextDrop(rd);
        break;
      }
      case 'ARRIVE_DROP': {
        const rd = riders.get(ev.riderId)!;
        const o = orders.get(ev.orderId)!;
        rd.pos = positionAt(rd, now);
        rd.move = null;
        o.status = 'DELIVERED';
        o.deliveredAt = now;
        openOrders--;
        rd.orders = rd.orders.filter((id) => id !== o.id);
        setBusy(rd);
        if (rd.orders.length === 0) {
          rd.idleSince = now;
          if (rd.status === 'BUSY') rd.status = 'IDLE';
          // Riders drift back towards busy kitchens while idle (real riders follow the demand heat-map).
          // No arrival event: they are simply moving and can be offered work on the way.
          travel(rd, pointNear(rng, pickRestaurant(rng.next()).location, 800, BLR_BBOX));
        } else nextDrop(rd);
        break;
      }
      case 'GPS_TICK': {
        // Every rider "pings" every 4 s — except inside a GPS outage (their position goes stale).
        for (const rd of riders.values()) {
          const p = positionAt(rd, now);
          if (inOutage(p, now)) continue;
          grid.upsert(rd.id, p);
          rd.lastPingAt = now;
        }
        if (now < hardStop) queue.push({ t: now + GPS_TICK_MS, type: 'GPS_TICK' });
        break;
      }
    }
    // Stop once every order has finished and no more orders will arrive.
    if (now > end && openOrders === 0) break;
  }

  // Close open busy intervals for utilisation.
  for (const rd of riders.values())
    if (rd.busySince !== null) rd.busyMs += Math.min(now, end) - Math.max(rd.busySince, measureFrom);

  // ---------- metrics (orders placed after warm-up) ----------
  const measured = [...orders.values()].filter((o) => o.measured && o.placedAt < end);
  const delivered = measured.filter((o) => o.deliveredAt !== undefined);
  const deliveryMin = delivered.map((o) => (o.deliveredAt! - o.placedAt) / 60_000);
  const withPickup = delivered.filter(
    (o) => o.arrivePickupAt !== undefined && o.foodReadyAt !== undefined && o.pickupStartAt !== undefined,
  );
  const totalOffers = measured.reduce((a, o) => a + o.offersSent, 0);
  const assigned = measured.filter((o) => o.assignedAt !== undefined).length;
  const metrics: SimMetrics = {
    ordersMeasured: measured.length,
    delivered: delivered.length,
    everUnassignable: measured.filter((o) => o.everUnassignable).length,
    notDelivered: measured.length - delivered.length,
    deliveryP50Min: r2(pct(deliveryMin, 50)),
    deliveryP90Min: r2(pct(deliveryMin, 90)),
    deliveryMeanMin: r2(avg(deliveryMin)),
    latePct: r2((100 * delivered.filter((o) => o.deliveredAt! > o.promisedAt!).length) / Math.max(1, delivered.length)),
    failedPct: r2(
      (100 * (measured.length - delivered.filter((o) => o.deliveredAt! <= o.promisedAt!).length)) /
        Math.max(1, measured.length),
    ),
    avgRiderWaitSec: r2(avg(withPickup.map((o) => Math.max(0, (o.foodReadyAt! - o.arrivePickupAt!) / 1000)))),
    avgFoodWaitSec: r2(avg(withPickup.map((o) => Math.max(0, (o.pickupStartAt! - o.foodReadyAt!) / 1000)))),
    offerAcceptance: r2(assigned / Math.max(1, totalOffers)),
    offersPerOrder: r2(totalOffers / Math.max(1, assigned)),
    utilizationPct: r2(
      (100 * [...riders.values()].reduce((a, rd) => a + rd.busyMs, 0)) / (riders.size * (end - measureFrom)),
    ),
    batchedPct: r2((100 * delivered.filter((o) => o.isBatch).length) / Math.max(1, delivered.length)),
  };
  return {
    scenario: scenario.name,
    strategy,
    seed: opts.seed,
    batching,
    metrics,
    invariantViolations: violations,
    events,
    wallMs: Math.round(performance.now() - wallStart),
  };
}
