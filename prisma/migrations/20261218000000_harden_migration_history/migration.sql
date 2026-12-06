-- Phase 14: hardening.
--
-- The Phase 3 migration granted gymconnect_app read and write on every table that existed then,
-- which included Prisma's migration history. The API must never be able to fake or erase that
-- history (it decides which migrations run next). It keeps SELECT: the readiness probe checks
-- that every migration of the running build is applied.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON "_prisma_migrations" FROM gymconnect_app;
GRANT SELECT ON "_prisma_migrations" TO gymconnect_app;

-- The production setup (deploy/postgres/init) revokes CONNECT on the database from PUBLIC, so the
-- API's group role is granted it explicitly. Harmless where PUBLIC still has it.
DO $$
BEGIN
    EXECUTE format('GRANT CONNECT, TEMPORARY ON DATABASE %I TO gymconnect_app', current_database());
END
$$;
