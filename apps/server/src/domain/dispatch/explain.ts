// Turns a ranking into the explanation record stored in dispatch_decisions.candidates (INV-9)
// and a one-line human summary (used by the ops UI and the copilot).
import { DECISION_TOP_N } from './config.ts';
import type { ScoredCandidate } from './types.ts';

export interface CandidateRecord {
  rank: number;
  riderId: string;
  distanceM: number;
  etaPickupSec: number;
  arrivalAt: string;
  riderWaitSec: number;
  foodWaitSec: number;
  pAccept: number;
  gpsAgeSec: number;
  activeOrders: number;
  isBatch: boolean;
  idleMinutes: number;
  terms: ScoredCandidate['terms'];
  cost: number;
}

export function decisionRecord(ranked: readonly ScoredCandidate[], topN = DECISION_TOP_N): CandidateRecord[] {
  return ranked.slice(0, topN).map((c, i) => ({
    rank: i + 1,
    riderId: c.riderId,
    distanceM: c.distanceM,
    etaPickupSec: c.etaPickupSec,
    arrivalAt: c.arrivalAt.toISOString(),
    riderWaitSec: c.riderWaitSec,
    foodWaitSec: c.foodWaitSec,
    pAccept: Math.round(c.pAccept * 1000) / 1000,
    gpsAgeSec: c.gpsAgeSec,
    activeOrders: c.activeOrders,
    isBatch: c.isBatch,
    idleMinutes: c.idleMinutes,
    terms: c.terms,
    cost: c.cost,
  }));
}

const TERM_LABEL: Record<keyof ScoredCandidate['terms'], string> = {
  food: 'food waiting',
  wait: 'rider waiting at restaurant',
  eta: 'pickup travel time',
  acc: 'risk of decline',
  stale: 'GPS age',
  load: 'current load',
  batch: 'batching penalty',
  fair: 'fairness bonus',
};

/** "Chosen over <runner-up>: lower rider waiting at restaurant (−120) and risk of decline (−120)". */
export function whyChosen(winner: CandidateRecord, runnerUp: CandidateRecord | undefined): string {
  if (!runnerUp) return 'Only eligible rider.';
  const diffs = (Object.keys(winner.terms) as (keyof CandidateRecord['terms'])[])
    .map((k) => ({ k, d: Math.round((winner.terms[k] - runnerUp.terms[k]) * 100) / 100 }))
    .filter((x) => x.d < 0)
    .sort((a, b) => a.d - b.d)
    .slice(0, 2)
    .map((x) => `${TERM_LABEL[x.k]} (${x.d})`);
  const margin = Math.round((runnerUp.cost - winner.cost) * 100) / 100;
  return `Cost ${winner.cost} vs ${runnerUp.cost} (better by ${margin})${diffs.length ? `: lower ${diffs.join(' and ')}` : ''}.`;
}
