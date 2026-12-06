# API + worker image (one image, two commands; ADR-0001). Build from the repo root:
#   docker build -f apps/server/Dockerfile -t dispatch-server .
# TypeScript runs through tsx (a runtime dependency): the code uses constructor parameter properties, which Node's
# built-in type stripping does not support.
FROM node:26-slim AS deps
WORKDIR /app
ENV NODE_ENV=production
# Every workspace manifest is copied so the lockfile matches; only server + shared runtime deps are installed.
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
COPY apps/simulator/package.json apps/simulator/
RUN npm ci --omit=dev --workspace @de/server --workspace @de/shared --no-audit --no-fund

FROM node:26-slim
WORKDIR /app
ENV NODE_ENV=production
COPY --from=deps /app/node_modules ./node_modules
COPY --from=deps /app/package.json ./
COPY tsconfig.base.json ./
COPY packages/shared ./packages/shared
COPY apps/server/package.json apps/server/tsconfig.json ./apps/server/
COPY apps/server/src ./apps/server/src
WORKDIR /app/apps/server
USER node
EXPOSE 3000
# api by default; the worker and migrations use `command:` in docker-compose.prod.yml.
CMD ["npm", "run", "start:api"]
