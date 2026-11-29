---
paths:
  - "apps/web/**"
---

# Frontend rules (React web app)

## Structure
- One Vite app, four role areas: `/customer`, `/restaurant`, `/rider`, `/ops` plus `/login`. Code per area in `src/features/<area>/`; shared UI in `src/components/`; API client, socket client and hooks in `src/lib/`.
- Route guards by role from the decoded access token; the server still enforces everything (UI checks are convenience only).
- Server state with TanStack Query (query keys in `src/lib/query-keys.ts`). Local UI state with `useState`/`useReducer`. No Redux.
- All request/response types come from `packages/shared` (Zod infer). No hand-written duplicate types.

## API & realtime
- One `apiClient` (fetch wrapper): attaches access token, refreshes once on 401, maps error envelope to `ApiError`. Never call `fetch` directly in components.
- One Socket.IO client per tab, created after login, auth token in handshake. Subscribe/unsubscribe in effects with cleanup. Socket payloads validated with the shared Zod schemas before use.
- Optimistic updates only for harmless UI (toggling menu availability). Never optimistically show an order or offer as accepted.

## Maps (Leaflet)
- `react-leaflet` v5 with `preferCanvas`. Riders on the ops map are drawn as canvas circle markers, not DOM markers. Request only riders in the current viewport (bbox) and throttle redraws to ≤ 2/sec.
- OSM tile usage: set the attribution, cache-friendly tile URL from `VITE_TILE_URL`, and no bulk tile downloading (OSM tile policy).
- Coordinates in UI are `{lat, lng}`; never pass GeoJSON `[lng, lat]` arrays to Leaflet without the helper in `src/lib/geo.ts`.

## UX & accessibility
- Every async view has loading, empty and error states. Errors show the envelope `message`, not raw JSON.
- Rider app is mobile-first (360px width), big tap targets (≥ 44px), offer countdown visible.
- Semantic HTML, labels on inputs, keyboard navigable, color is never the only signal (status badges have text).
- Tailwind v4 utility classes; shared tokens in `src/styles/theme.css`. No inline style objects except computed map/chart values.

## Security
- Access token kept in memory only (not localStorage). Refresh via httpOnly cookie.
- Never render HTML from the server (`dangerouslySetInnerHTML` forbidden). Copilot answers render as plain text/markdown via a sanitizing renderer.
- No secrets in `VITE_*` variables; they ship to the browser.
