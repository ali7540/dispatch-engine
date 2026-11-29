-- 0002_grants: least-privilege access (docs/DB_SCHEMA.md §1).
-- Roles themselves (and their passwords) are created by infra/postgres/init/01-roles.sh.
-- dispatch_app: DML only, no DDL. dispatch_copilot_ro gets SELECT on copilot_* views in T33.

REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO dispatch_app, dispatch_copilot_ro;

GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO dispatch_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO dispatch_app;

-- Tables created by later migrations (run as the owner) get the same grants automatically.
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO dispatch_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO dispatch_app;

-- The migration bookkeeping table is not the app's business.
REVOKE ALL ON schema_migrations FROM dispatch_app;
