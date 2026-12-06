# Web SPA built by Vite, served by Caddy together with the reverse proxy to the API (same origin: cookies,
# /api and /socket.io need no CORS). Build from the repo root:
#   docker build -f apps/web/Dockerfile -t dispatch-web .
FROM node:26-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
COPY apps/simulator/package.json apps/simulator/
RUN npm ci --workspace @de/web --workspace @de/shared --no-audit --no-fund
COPY tsconfig.base.json ./
COPY packages/shared ./packages/shared
COPY apps/web ./apps/web
# VITE_* values are public (shipped to the browser); never pass secrets here.
ARG VITE_TILE_URL=https://tile.openstreetmap.org/{z}/{x}/{y}.png
ARG VITE_TILE_ATTRIBUTION="&copy; OpenStreetMap contributors"
ARG VITE_SIM_MOVEMENT=false
ENV VITE_TILE_URL=$VITE_TILE_URL VITE_TILE_ATTRIBUTION=$VITE_TILE_ATTRIBUTION VITE_SIM_MOVEMENT=$VITE_SIM_MOVEMENT
RUN npm run build --workspace @de/web

FROM caddy:2-alpine
COPY infra/caddy/Caddyfile /etc/caddy/Caddyfile
COPY --from=build /app/apps/web/dist /srv
