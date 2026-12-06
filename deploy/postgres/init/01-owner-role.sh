#!/bin/sh
# Runs once, when the PostgreSQL data volume is created (docker-entrypoint-initdb.d).
#
# Creates gymconnect_owner: the role that owns the schema and runs migrations. It is NOT a
# superuser and cannot bypass Row-Level Security; it may create roles (the migrations create the
# gymconnect_app group, and the migrate job creates the API's login role inside it).
set -eu

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
  -v owner_password="$DB_OWNER_PASSWORD" -v db="$POSTGRES_DB" <<'SQL'
CREATE ROLE gymconnect_owner LOGIN NOSUPERUSER NOBYPASSRLS CREATEROLE NOCREATEDB
  PASSWORD :'owner_password';
ALTER DATABASE :"db" OWNER TO gymconnect_owner;
-- PostgreSQL 15+: the public schema belongs to the database owner.
REVOKE ALL ON DATABASE :"db" FROM PUBLIC;
GRANT CONNECT, TEMPORARY ON DATABASE :"db" TO gymconnect_owner;
SQL
