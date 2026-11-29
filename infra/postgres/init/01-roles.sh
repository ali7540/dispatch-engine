#!/usr/bin/env bash
# Runs once when the Postgres container initialises an empty data directory.
# Creates the least-privilege roles (passwords come from env, never from migrations) and the eval DB.
# Grants on tables are done by migrations (0002_grants.sql).
set -euo pipefail

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
  -v app_pw="$DB_APP_PASSWORD" -v ro_pw="$DB_COPILOT_RO_PASSWORD" -v db="$POSTGRES_DB" <<'SQL'
CREATE ROLE dispatch_app LOGIN PASSWORD :'app_pw';
CREATE ROLE dispatch_copilot_ro LOGIN PASSWORD :'ro_pw';
ALTER ROLE dispatch_copilot_ro SET default_transaction_read_only = on;
ALTER ROLE dispatch_copilot_ro SET statement_timeout = '2s';
GRANT CONNECT ON DATABASE :"db" TO dispatch_app, dispatch_copilot_ro;
SQL

# Separate database for the copilot eval world (dev only; not created for the test DB).
if [[ "$POSTGRES_DB" == *_dev ]]; then
  psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
    -c "CREATE DATABASE dispatch_eval OWNER \"$POSTGRES_USER\";" \
    -c "GRANT CONNECT ON DATABASE dispatch_eval TO dispatch_app, dispatch_copilot_ro;"
fi
