// Every Redis key is built here (backend.md: no inline key strings). Prefix "de:" = dispatch engine.
// Full key table: docs/DB_SCHEMA.md §5.

export const keys = {
  ridersGeo: () => 'de:geo:riders',
  rider: (riderId: string) => `de:rider:${riderId}`,
  riderReservation: (riderId: string) => `de:rider:${riderId}:reservation`,
  stream: (name: 'orders' | 'offers' | 'riders' | 'locations' | 'dlq') => `de:stream:${name}`,
  rateLimit: (bucket: string, subject: string) => `de:rl:${bucket}:${subject}`,
  /** Short-lived cache of an analytics response (T28, 30 s TTL). */
  analyticsCache: (hash: string) => `de:cache:analytics:${hash}`,
  /** Copilot: global tokens used on a UTC day, and one user's requests that day (T33). */
  copilotTokens: (day: string) => `de:copilot:tokens:${day}`,
  copilotUserDay: (userId: string, day: string) => `de:copilot:req:${userId}:${day}`,
  /** Claim of one period of a periodic worker job (sweeper, reconciler, ml-refresh) across workers, T36. */
  runLock: (job: string) => `de:lock:${job}`,
  /** Marks an ops alert as already pushed to the ops room, so N API instances emit it once (T36). */
  alertSent: (alertId: string) => `de:alert-sent:${alertId}`,
  processed: (consumer: string, eventId: string) => `de:processed:${consumer}:${eventId}`,
  lastHistorySample: (riderId: string) => `de:rider:${riderId}:last-history`,
} as const;

/** TTL for a rider's live hash; refreshed on every accepted ping (DB_SCHEMA §5). */
export const RIDER_HASH_TTL_SEC = 3600;
/** Approximate max length of the location stream (XADD MAXLEN ~). */
export const LOCATION_STREAM_MAXLEN = 200_000;
export const EVENT_STREAM_MAXLEN = 100_000;
