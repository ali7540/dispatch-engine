// When should dispatch start, and what delivery time do we promise? — docs/DISPATCH_ENGINE.md §3, §13.
// Idea: don't send a rider the moment the order is accepted; send them so they arrive just as
// the food is ready (less rider waiting, less cold food).
import type { DispatchStrategy } from '@de/shared';
import { heuristicTravelSec, type LatLng } from './geo.ts';

export const DISPATCH_BUFFER_SEC = 120;
export const DEFAULT_PICKUP_ETA_SEC = 420;
export const PROMISE_SLACK_SEC = 300;

export interface TimingInput {
  now: Date;
  acceptedAt: Date;
  prepSec: number;
  strategy: DispatchStrategy;
  /** Median rider → restaurant travel time for this zone/hour (seconds). */
  expectedPickupEtaSec?: number;
}

export const readyAtEstimate = (acceptedAt: Date, prepSec: number): Date =>
  new Date(acceptedAt.getTime() + prepSec * 1000);

/** NEAREST (baseline) dispatches immediately; SMART waits until ready − pickup ETA − buffer. */
export function computeDispatchAt(input: TimingInput): Date {
  if (input.strategy === 'NEAREST') return input.now;
  const readyAt = readyAtEstimate(input.acceptedAt, input.prepSec);
  const eta = input.expectedPickupEtaSec ?? DEFAULT_PICKUP_ETA_SEC;
  const target = readyAt.getTime() - (eta + DISPATCH_BUFFER_SEC) * 1000;
  return new Date(Math.max(input.now.getTime(), target));
}

/** Promised delivery time = ready time + heuristic drop leg + slack. */
export function computePromisedAt(readyAt: Date, pickup: LatLng, drop: LatLng): Date {
  return new Date(readyAt.getTime() + (heuristicTravelSec(pickup, drop) + PROMISE_SLACK_SEC) * 1000);
}
