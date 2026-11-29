# Security rules (all code)

## Secrets & config
- All config via `apps/server/src/config/settings.ts` (Zod). The only file allowed to read `process.env`. `services/ml/app/settings.py` (pydantic-settings) for Python.
- `.env` is git-ignored. `.env.example` holds every variable with a fake value + comment. Add new vars there in the same commit.
- Never print settings objects; `settings.redacted()` for logs.
- Fail fast at boot if a required secret is missing in non-test environments. `JWT_SECRET` must be ≥ 32 bytes.

## AuthN / AuthZ
- Passwords: argon2id (`argon2` package) with library defaults or stronger. Never log or return password hashes.
- Access JWT: 15 min, HS256, claims `{ sub, role, sid }`. Refresh token: random 32 bytes, stored **hashed** (SHA-256) in `refresh_tokens`, httpOnly + Secure + SameSite=Lax cookie, rotated on every use; reuse of a revoked token revokes the whole session family.
- Every route declares its roles with `requireRole(...)`. Ownership is checked in the **service**, not just the route (restaurant can only touch its own orders; rider only offers addressed to them; customer only their orders).
- Socket.IO: authenticate in the handshake (`auth.token`), re-check role and ownership on every `join` request. Never trust room names sent by the client.
- Ops-only actions (manual reassign, rider suspend, copilot) write to `audit_log` with actor, action, target and reason.

## Input & output
- Validate every request body, query, param and socket payload with Zod from `packages/shared`. Reject unknown keys (`.strict()`).
- Body size limit 64 KB (location batch endpoint 256 KB). Coordinates validated against the city bounding box from settings.
- All SQL lives in `repo.ts` files and uses bound parameters (`$1, $2…`) through `pg`. **Never build SQL with string concatenation or template interpolation of values.** Dynamic identifiers (sort columns) come from a hard-coded allow-list.
- Error responses use the envelope in `docs/API.md`; never leak stack traces, SQL or internal IDs of other users.
- Helmet on, CORS allow-list from `CORS_ORIGINS`, `trust proxy` set explicitly.

## Abuse controls
- Per-user (and per-IP for auth routes) rate limits in Redis, values in `docs/API.md → Rate limits`. Limits are enforced per authenticated user id, not just per IP.
- Location pings: max 1 per second per rider, max speed sanity check (see dispatch-safety).
- Idempotency-Key required on order creation and offer accept; stored 24h.

## Privacy
- Customer exact address/coordinates: visible to the assigned rider (from ASSIGNED until 30 min after DELIVERED), the restaurant (area only, not exact pin), ops.
- Rider live location: visible to ops always; to a customer **only** while that customer's order is in ASSIGNED, AT_PICKUP or PICKED_UP. Never to restaurants.
- Logs round coordinates to 3 decimals; never log phone numbers or addresses.

## Dependencies
- `npm audit --omit=dev` and `pip-audit` run in CI; high/critical findings block merge unless an ADR documents why.
- No packages with install scripts unless justified in PROGRESS.md.
