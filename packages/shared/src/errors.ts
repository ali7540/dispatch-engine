// Error codes and their HTTP statuses. Must match docs/API.md §1.3 exactly (tested).

export const ERROR_HTTP_STATUS = {
  VALIDATION_ERROR: 400,
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  INVALID_TRANSITION: 409,
  OFFER_NOT_PENDING: 409,
  RIDER_UNAVAILABLE: 409,
  RESTAURANT_CLOSED: 409,
  ITEM_UNAVAILABLE: 409,
  OFFER_EXPIRED: 410,
  IDEMPOTENCY_KEY_REUSED: 422,
  OUT_OF_SERVICE_AREA: 422,
  LOCATION_REJECTED: 422,
  GEOFENCE_VIOLATION: 422,
  RATE_LIMITED: 429,
  COPILOT_BUDGET_EXCEEDED: 429,
  DEPENDENCY_UNAVAILABLE: 503,
  INTERNAL: 500,
} as const;

export type ErrorCode = keyof typeof ERROR_HTTP_STATUS;
export const ERROR_CODES = Object.keys(ERROR_HTTP_STATUS) as ErrorCode[];

/** Shape of every error response body: `{ error: ErrorBody }`. */
export interface ErrorBody {
  code: ErrorCode;
  message: string;
  details?: Record<string, unknown>;
  requestId?: string;
}
