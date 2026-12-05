// Dispatch constants and default weights — single source of truth (docs/DISPATCH_ENGINE.md §5.2, §14).
// Runtime overrides come from the dispatch_config table (ops UI, audited). Changing these defaults
// requires a simulator compare report in reports/ (dispatch-safety.md).

/** Cost weights; every term is in "seconds-equivalent" so they can be added together. */
export interface Weights {
  food: number; // per second cooked food waits for the rider (customer gets cold food)
  wait: number; // per second the rider waits at the restaurant (wasted fleet time)
  eta: number; // per second of pickup travel
  acc: number; // cost of a likely decline: multiplied by (1 − pAccept)
  stale: number; // per second of GPS age (older position = less certain ETA)
  load: number; // per order the rider already carries
  batch: number; // flat penalty for making this a batched second order
  fair: number; // bonus per idle minute (capped) so long-idle riders get work
}

export const DEFAULT_WEIGHTS: Weights = Object.freeze({
  food: 1.0,
  wait: 0.5,
  eta: 0.3,
  acc: 300,
  stale: 2.0,
  load: 120,
  batch: 60,
  fair: 4,
});

export const OFFER_TTL_SEC = 20;
export const MAX_ATTEMPTS = 5;
export const RADII_M = [2000, 4000, 7000] as const;
export const MIN_CANDIDATES = 3;
export const MAX_CANDIDATES_PER_RADIUS = 50;
export const GPS_STALE_SEC = 30;
export const RIDER_OFFLINE_SEC = 120;
export const NO_CANDIDATE_RETRY_SEC = 15;
export const AUTO_RETRY_SEC = 60;
export const MAX_AUTO_RETRIES = 3;
export const FAIRNESS_CAP_MIN = 30;
export const DECISION_TOP_N = 10;
/** Unassigned rider who goes stale before pickup is replaced after this long (DISPATCH_ENGINE §9). */
export const ASSIGNED_STALE_REDISPATCH_SEC = 120;
