// Plain data shapes the dispatch domain works on. Built by modules/dispatch from Redis + Postgres.
import type { RiderLiveStatus } from '@de/shared';
import type { LatLng } from '../geo.ts';

export interface RiderCandidate {
  riderId: string;
  position: LatLng;
  gpsAgeSec: number;
  status: RiderLiveStatus;
  activeOrders: number;
  maxBatch: number;
  hasPendingOffer: boolean;
  suspended: boolean;
  /** Accepted ÷ offered over 7 days, or null if no history (a prior is used). */
  acceptanceRate7d: number | null;
  /** Minutes since the rider last finished/started work, for fairness. */
  idleMinutes: number;
  /** Set only for BUSY riders that can take this order as a batch (T21): seconds until they reach the restaurant. */
  batchRemainingSec?: number | null;
}

export interface OrderToDispatch {
  orderId: string;
  pickup: LatLng;
  drop: LatLng;
  readyAt: Date;
  excludedRiderIds: readonly string[];
  /** Needed for batching (same-restaurant rule); without it no rider is batch-compatible. */
  restaurantId?: string;
}

/** Score terms, all in seconds-equivalent (already multiplied by their weights). */
export interface CostTerms {
  food: number;
  wait: number;
  eta: number;
  acc: number;
  stale: number;
  load: number;
  batch: number;
  fair: number;
}

export interface ScoredCandidate {
  riderId: string;
  distanceM: number;
  etaPickupSec: number;
  arrivalAt: Date;
  riderWaitSec: number;
  foodWaitSec: number;
  pAccept: number;
  gpsAgeSec: number;
  activeOrders: number;
  isBatch: boolean;
  idleMinutes: number;
  terms: CostTerms;
  cost: number;
}
