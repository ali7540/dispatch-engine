// Server-side pricing (INV-8): integers in paise only, never taken from the client.
// Formulas: docs/DISPATCH_ENGINE.md §12.
import { DETOUR_FACTOR, haversineM, type LatLng } from './geo.ts';

export const DELIVERY_BASE_PAISE = 2500;
export const DELIVERY_FREE_KM = 2;
export const DELIVERY_PER_KM_PAISE = 800;
export const DELIVERY_CAP_PAISE = 9900;
export const PAYOUT_BASE_PAISE = 2000;
export const PAYOUT_PER_KM_PAISE = 600;
export const PAYOUT_BATCH_BONUS_PAISE = 1000;

/** Estimated road distance in km between two points. */
export const roadKm = (a: LatLng, b: LatLng): number => (haversineM(a, b) * DETOUR_FACTOR) / 1000;

export function itemsTotalPaise(items: readonly { unitPricePaise: number; quantity: number }[]): number {
  return items.reduce((sum, i) => sum + i.unitPricePaise * i.quantity, 0);
}

export function deliveryFeePaise(pickup: LatLng, drop: LatLng): number {
  const extraKm = Math.max(0, roadKm(pickup, drop) - DELIVERY_FREE_KM);
  return Math.min(DELIVERY_CAP_PAISE, DELIVERY_BASE_PAISE + Math.round(DELIVERY_PER_KM_PAISE * extraKm));
}

/** Rider payout for one order: base + per-km for the pickup leg and the drop leg (+ batch bonus). */
export function riderPayoutPaise(pickupLegKm: number, dropLegKm: number, isBatch = false): number {
  return (
    PAYOUT_BASE_PAISE +
    Math.round(PAYOUT_PER_KM_PAISE * (Math.max(0, pickupLegKm) + Math.max(0, dropLegKm))) +
    (isBatch ? PAYOUT_BATCH_BONUS_PAISE : 0)
  );
}
