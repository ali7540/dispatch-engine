# Runbook (T38): deploy, rollback, rotate secrets, restore a backup

Target: one Linux VM with Docker Engine + Compose v2 (ADR-0010 option 1; the platform is the human's choice).
Everything runs from `docker-compose.prod.yml`; only Caddy (`web`) publishes ports 80/443 and gets the TLS
certificate for `DOMAIN` automatically. Commands below run on the VM in the repo checkout.

> Status: written and checked with `docker compose config` locally. **The images have not been built or run yet**
> (needs base-image downloads and a VM). Treat the first deploy as a rehearsal and note anything that differs here.

## 0. One-time setup
1. DNS: an `A` record for `DOMAIN` → the VM's public IP. Open ports 80 and 443 (TCP) and 443/UDP; keep 22 for SSH
   (key-only). Nothing else.
2. Install Docker Engine + Compose plugin; clone the repo.
3. Create `.env.production` (git-ignored) next to `docker-compose.prod.yml`, mode 600:
   ```bash
   umask 077
   cat > .env.production <<EOF
   DOMAIN=dispatch.example.com
   POSTGRES_PASSWORD=$(openssl rand -hex 24)
   DB_APP_PASSWORD=$(openssl rand -hex 24)
   DB_COPILOT_RO_PASSWORD=$(openssl rand -hex 24)
   JWT_SECRET=$(openssl rand -hex 32)
   METRICS_TOKEN=$(openssl rand -hex 24)
   ML_SERVICE_TOKEN=$(openssl rand -hex 24)
   RELEASE=$(git rev-parse --short HEAD)
   BACKUP_KEEP_DAYS=7
   EOF
   ```
   On an arm64 VM also set `POSTGIS_IMAGE=imresamu/postgis:17-3.5` (see `infra/scripts/postgis-image.sh`).
   Copilot stays off (`COPILOT_ENABLED` unset) until its evals pass with a real model (review R4 #3).
4. Keep a copy of `.env.production` in a password manager: without it the backups cannot be restored with the same
   roles.

## 1. Deploy (also every update)
```bash
git fetch && git checkout <commit>            # a commit whose make check + make test-e2e were green
sed -i "s/^RELEASE=.*/RELEASE=$(git rev-parse --short HEAD)/" .env.production
docker compose -f docker-compose.prod.yml --env-file .env.production build
docker compose -f docker-compose.prod.yml --env-file .env.production up -d
docker compose -f docker-compose.prod.yml --env-file .env.production ps     # migrate: exited (0); others healthy
```
Order is enforced by `depends_on`: Postgres/Redis healthy → `migrate` runs forward-only migrations and exits →
`api` + `worker` start → `web` (Caddy) starts once the API is ready. The worker gets 30 s to finish in-flight
work on SIGTERM.

Smoke checks (paste the output into the deploy log / TASKS T38 evidence):
```bash
curl -sS https://$DOMAIN/healthz                                     # {"status":"ok"}
curl -sSI https://$DOMAIN/ | grep -iE 'strict-transport|x-content-type'
curl -s -o /dev/null -w '%{http_code}\n' -X POST https://$DOMAIN/api/v1/dev/sim/tokens   # 404 (T38 AC2)
curl -s -o /dev/null -w '%{http_code}\n' https://$DOMAIN/metrics                       # 404 (internal only)
curl -sSI -X POST https://$DOMAIN/api/v1/auth/login -H 'content-type: application/json' \
  -d '{"email":"nobody@example.com","password":"wrong-password"}' | head -1             # 401, no stack trace
```
Log in through the browser for each role and check the refresh cookie is `Secure; HttpOnly; SameSite=Lax`
(T38 AC1, 👤).

Demo accounts: `make seed` refuses `NODE_ENV=production` on purpose. How a public demo gets its accounts is an
open decision (PROGRESS Q7).

## 2. Rollback
Migrations are forward-only, so roll back code, not schema:
```bash
git checkout <previous-good-commit>
sed -i "s/^RELEASE=.*/RELEASE=$(git rev-parse --short HEAD)/" .env.production
docker compose -f docker-compose.prod.yml --env-file .env.production up -d --build api worker web
```
If the bad release ran a migration the old code cannot work with, restore the last backup taken before the deploy
(§4) instead. Before a deploy that contains a migration, take a manual backup first:
`docker compose -f docker-compose.prod.yml --env-file .env.production exec backup sh -c 'pg_dump -Fc -f /backups/pre-deploy-$(date -u +%Y%m%dT%H%M%SZ).dump'`.

## 3. Rotate secrets
| Secret | Effect of rotating | Steps |
|---|---|---|
| `JWT_SECRET` | every access token becomes invalid (users refresh or log in again within 15 min) | new value in `.env.production` → `up -d api worker` |
| `METRICS_TOKEN`, `ML_SERVICE_TOKEN` | scraper / API↔ML calls fail until both sides have the new value (dispatch falls back to the heuristic meanwhile) | new value → `up -d api worker ml` |
| `DB_APP_PASSWORD`, `DB_COPILOT_RO_PASSWORD` | the app loses DB access until restarted with the new value | `docker compose … exec postgres psql -U dispatch_owner -d dispatch_prod -c "ALTER ROLE dispatch_app PASSWORD '<new>'"` (same for `dispatch_copilot_ro`) → update `.env.production` → `up -d api worker` |
| `POSTGRES_PASSWORD` | migrations and backups use it | `ALTER ROLE dispatch_owner PASSWORD '<new>'` → update `.env.production` → `up -d migrate backup` |
| `LLM_API_KEY` | copilot only | revoke the old key at the provider, set the new one → `up -d api` |
| Refresh tokens (all sessions) | everyone must log in again | `exec postgres psql … -c "UPDATE refresh_tokens SET revoked_at = now() WHERE revoked_at IS NULL"` |

Never paste secrets into tickets, logs or chat; the API never logs them (`settings.redacted()`).

## 4. Backups and restore
- The `backup` service writes `./backups/<db>-<UTC time>.dump` (pg_dump custom format) once a day and keeps
  `BACKUP_KEEP_DAYS` days. Copy `./backups` off the VM daily (e.g. `rsync` to another machine or object storage),
  otherwise a lost VM loses the backups too.
- Redis needs no backup: it holds live state and jobs, rebuilt from Postgres (`rebuildRiderState`, the
  reconciler; open offers expire and are re-dispatched).

Restore (also rehearse this once on a scratch VM; an untested backup is not a backup):
```bash
docker compose -f docker-compose.prod.yml --env-file .env.production stop api worker web
docker compose -f docker-compose.prod.yml --env-file .env.production exec -T postgres \
  pg_restore -U dispatch_owner -d dispatch_prod --clean --if-exists --no-owner --role=dispatch_owner < backups/<file>.dump
docker compose -f docker-compose.prod.yml --env-file .env.production exec redis redis-cli FLUSHDB
docker compose -f docker-compose.prod.yml --env-file .env.production up -d
```
After the restore the worker's reconciler rebuilds rider state from Postgres within 60 s; riders reappear on the
map with their next ping.

## 5. Observe
- `docker compose … logs -f api worker` (structured pino JSON, with request ids).
- `/metrics` is not public; scrape it from the VM: `curl -H "authorization: Bearer $METRICS_TOKEN" http://<api-container>:3000/metrics`.
- Alerts in the ops app (`/ops/alerts`) cover unassignable orders, riders lost with food, and stream problems.
