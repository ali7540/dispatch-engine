# Coding style (all code)

## TypeScript
- `strict: true`, `noUncheckedIndexedAccess: true`, `exactOptionalPropertyTypes: true`. No `any`; use `unknown` and narrow. No `@ts-ignore` (use `@ts-expect-error` with a reason only in tests).
- ESM only. Named exports; no default exports except React route components where the router requires them.
- File names `kebab-case.ts`; types/classes `PascalCase`; functions/vars `camelCase`; constants `SCREAMING_SNAKE_CASE`; DB columns `snake_case`.
- Prefer small pure functions. A function over ~50 lines or with more than 3 levels of nesting gets split.
- Errors: throw `AppError(code, message, details?)` from `apps/server/src/lib/errors.ts`. Never throw strings. Never swallow errors; log with context and rethrow or map.
- Use `Result`-style returns only inside `src/domain/**` when failure is an expected outcome (e.g. "no candidate found"), so callers must handle it.
- Time: store UTC `timestamptz`; pass `Clock` (`now(): Date`) into services; never call `Date.now()` in domain or service code.
- IDs: UUID v7 generated in the app (`uuidv7()` from `apps/server/src/lib/ids.ts`), so they sort by time.
- Money: integer paise (`amount_paise`). Never floats for money.
- Distances in meters, durations in seconds, coordinates as `{ lat, lng }` in API/TS and `geography(Point,4326)` in DB. **PostGIS and GeoJSON use lng,lat order** — convert only in `src/lib/geo.ts`.

## Python (services/ml)
- Python 3.12, type hints everywhere, `ruff` + `mypy --strict` on `app/` and `training/`.
- Pydantic models for every request/response. No notebooks in the main path; exploration notebooks live in `services/ml/notebooks/` and are never imported.

## General
- No dead code, commented-out code or TODOs without a TASKS.md follow-up ID (`// TODO(T31): ...`).
- Comments explain *why*, not *what*. Every non-obvious constant (timeouts, weights, radii) has a comment pointing to `docs/DISPATCH_ENGINE.md` or an ADR.
- Formatting is owned by Prettier/ruff format; don't hand-format.
- Log with the shared pino logger (`logger.child({ module })`), structured fields, no `console.log` in committed code (simulator CLI output excepted).
- Never log secrets, tokens, passwords, full addresses or exact customer coordinates (round to 3 decimals in logs).
