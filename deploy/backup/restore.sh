#!/bin/sh
# Restores a GymConnect dump (runs in the `backup` service, as the superuser).
#
#   restore.sh /backups/gymconnect-20261206-020000.dump [target_database]
#
# The target database must not exist yet; it defaults to gymconnect_restore_<time>, so the live
# database is never overwritten. To recover after a loss, restore into POSTGRES_DB on a fresh
# server BEFORE starting the api and worker (see README > Deployment > Restore).
set -eu

dump=${1:?usage: restore.sh <dump file> [target database]}
target=${2:-gymconnect_restore_$(date +%Y%m%d%H%M%S)}

log() { echo "restore: $*"; }

[ -r "$dump" ] || { log "cannot read $dump"; exit 1; }
pg_restore --list "$dump" >/dev/null || { log "$dump is not a readable pg_dump archive"; exit 1; }

# psql substitutes :'var' only in scripts read from stdin, never in -c commands.
exists=$(echo "SELECT 1 FROM pg_database WHERE datname = :'name'" |
  psql -X -At -v ON_ERROR_STOP=1 -d postgres -v name="$target")
if [ -n "$exists" ]; then
  log "database $target already exists; choose another name or drop it first"
  exit 1
fi

# Roles live outside the dump. The owner is created at the server's first start; the API group
# role normally by the migrations, as the owner: on a fresh server, create it the same way (as
# the owner, so the owner may later grant it to the API's login role).
psql -X -q -v ON_ERROR_STOP=1 -d postgres <<'SQL'
SELECT NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gymconnect_owner') AS owner_missing,
       NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gymconnect_app') AS app_missing \gset
\if :owner_missing
  \echo 'role gymconnect_owner is missing: start the server once with deploy/postgres/init'
  \quit 1
\endif
\if :app_missing
  SET ROLE gymconnect_owner;
  CREATE ROLE gymconnect_app NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
  RESET ROLE;
\endif
SQL

log "creating database $target"
createdb --owner=gymconnect_owner "$target"
psql -X -q -v ON_ERROR_STOP=1 -d postgres -v db="$target" <<'SQL'
REVOKE ALL ON DATABASE :"db" FROM PUBLIC;
GRANT CONNECT, TEMPORARY ON DATABASE :"db" TO gymconnect_owner, gymconnect_app;
SQL

log "restoring $dump"
pg_restore --exit-on-error --no-password --dbname="$target" "$dump"

log "verifying"
psql -X -v ON_ERROR_STOP=1 -d "$target" <<'SQL'
SELECT 'migrations applied' AS check, count(*)::text AS value
  FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL
UNION ALL
SELECT 'tables with forced row security', count(*)::text
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relrowsecurity AND c.relforcerowsecurity
UNION ALL SELECT 'users', count(*)::text FROM users
UNION ALL SELECT 'gyms', count(*)::text FROM gyms;
SQL
log "done: $target"
