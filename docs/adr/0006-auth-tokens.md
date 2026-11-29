# ADR-0006: Short-lived JWT access tokens + rotating refresh tokens in httpOnly cookies

- Status: Accepted · Date: 2026-11-30 · Deciders: human

## Context
Four roles, browser apps, sockets that need auth, no third-party auth provider (free, self-contained).

## Options
| Option | Pros | Cons |
|---|---|---|
| Server sessions (cookie + Redis) | Easy revoke | Socket + API share cookie; CSRF concerns |
| Long-lived JWT in localStorage | Simple | XSS-stealable, no revoke |
| **15-min JWT in memory + rotating refresh token (hashed in DB, httpOnly cookie) with reuse detection** | Industry pattern, revocable, socket-friendly | More code |
| External provider (Auth0/Clerk) | Less code | Account dependency; less to explain |

## Decision
`jose` HS256 access tokens (`sub, role, sid`), argon2id passwords, refresh rotation with family revocation on reuse, SameSite=Lax cookie scoped to `/api/v1/auth`.

## Consequences
- Tests: refresh rotation, reuse detection, concurrent refresh, socket handshake with expired token.
- 👤 Production needs HTTPS for Secure cookies (deployment ADR-0010).
