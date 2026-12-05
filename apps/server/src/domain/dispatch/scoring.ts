// Scoring and ranking (DISPATCH_ENGINE §5). Pure: the caller supplies ETAs and acceptance probabilities,
// so the same code runs in the API/worker, in the offline simulator and in unit tests.
import type { DispatchStrategy } from '@de/shared';
import { haversineM } from '../geo.ts';
import { FAIRNESS_CAP_MIN, type Weights } from './config.ts';
import type { CostTerms, OrderToDispatch, RiderCandidate, ScoredCandidate } from './types.ts';

export interface ScoreInputs {
  etaPickupSec: number;
  pAccept: number;
}

const ZERO_TERMS: CostTerms = { food: 0, wait: 0, eta: 0, acc: 0, stale: 0, load: 0, batch: 0, fair: 0 };
const round2 = (x: number) => Math.round(x * 100) / 100;

export function scoreCandidate(
  strategy: DispatchStrategy,
  rider: RiderCandidate,
  order: OrderToDispatch,
  now: Date,
  weights: Weights,
  est: ScoreInputs,
): ScoredCandidate {
  const distanceM = Math.round(haversineM(rider.position, order.pickup));
  const isBatch = rider.batchRemainingSec !== undefined && rider.batchRemainingSec !== null;
  const travelSec = est.etaPickupSec + (isBatch ? rider.batchRemainingSec! : 0);
  const arrivalAt = new Date(now.getTime() + travelSec * 1000);
  const deltaSec = (order.readyAt.getTime() - arrivalAt.getTime()) / 1000;
  const riderWaitSec = Math.max(0, Math.round(deltaSec));
  const foodWaitSec = Math.max(0, Math.round(-deltaSec));
  const base = {
    riderId: rider.riderId,
    distanceM,
    etaPickupSec: est.etaPickupSec,
    arrivalAt,
    riderWaitSec,
    foodWaitSec,
    pAccept: est.pAccept,
    gpsAgeSec: rider.gpsAgeSec,
    activeOrders: rider.activeOrders,
    isBatch,
    idleMinutes: rider.idleMinutes,
  };

  if (strategy === 'NEAREST') {
    // Baseline: only distance matters.
    return { ...base, terms: { ...ZERO_TERMS, eta: distanceM }, cost: distanceM };
  }

  const terms: CostTerms = {
    food: round2(weights.food * foodWaitSec),
    wait: round2(weights.wait * riderWaitSec),
    eta: round2(weights.eta * est.etaPickupSec),
    acc: round2(weights.acc * (1 - est.pAccept)),
    stale: round2(weights.stale * rider.gpsAgeSec),
    load: round2(weights.load * rider.activeOrders),
    batch: isBatch ? round2(weights.batch) : 0,
    fair: round2(-weights.fair * Math.min(rider.idleMinutes, FAIRNESS_CAP_MIN)),
  };
  const cost = round2(Object.values(terms).reduce((a, b) => a + b, 0));
  return { ...base, terms, cost };
}

/** Lower cost wins; ties → fresher GPS → lower rider id (deterministic, DISPATCH_ENGINE §5.4). */
export function compareScored(a: ScoredCandidate, b: ScoredCandidate): number {
  if (a.cost !== b.cost) return a.cost - b.cost;
  if (a.gpsAgeSec !== b.gpsAgeSec) return a.gpsAgeSec - b.gpsAgeSec;
  return a.riderId < b.riderId ? -1 : a.riderId > b.riderId ? 1 : 0;
}

export function rankCandidates(
  strategy: DispatchStrategy,
  riders: readonly RiderCandidate[],
  order: OrderToDispatch,
  now: Date,
  weights: Weights,
  estimate: (r: RiderCandidate) => ScoreInputs,
): ScoredCandidate[] {
  return riders.map((r) => scoreCandidate(strategy, r, order, now, weights, estimate(r))).sort(compareScored);
}
