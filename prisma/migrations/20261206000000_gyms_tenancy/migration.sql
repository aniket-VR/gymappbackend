-- CreateEnum
CREATE TYPE "gym_status" AS ENUM ('ACTIVE', 'SUSPENDED');

-- CreateEnum
CREATE TYPE "gym_role" AS ENUM ('OWNER', 'MANAGER', 'RECEPTIONIST', 'TRAINER');

-- CreateEnum
CREATE TYPE "gym_staff_status" AS ENUM ('ACTIVE', 'REVOKED');

-- CreateTable
CREATE TABLE "gyms" (
    "id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "slug" VARCHAR(60) NOT NULL,
    "status" "gym_status" NOT NULL DEFAULT 'ACTIVE',
    "email" VARCHAR(254),
    "phone" VARCHAR(16),
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "gyms_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "gym_branches" (
    "id" UUID NOT NULL,
    "gym_id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "address_line1" VARCHAR(200) NOT NULL,
    "address_line2" VARCHAR(200),
    "city" VARCHAR(100) NOT NULL,
    "state" VARCHAR(100) NOT NULL,
    "postal_code" VARCHAR(20) NOT NULL,
    "country_code" CHAR(2) NOT NULL DEFAULT 'IN',
    "timezone" VARCHAR(64) NOT NULL DEFAULT 'Asia/Kolkata',
    "phone" VARCHAR(16),
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "gym_branches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "gym_staff" (
    "id" UUID NOT NULL,
    "gym_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "role" "gym_role" NOT NULL,
    "status" "gym_staff_status" NOT NULL DEFAULT 'ACTIVE',
    "added_by_id" UUID,
    "revoked_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "gym_staff_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "gym_staff_branches" (
    "gym_id" UUID NOT NULL,
    "staff_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "gym_staff_branches_pkey" PRIMARY KEY ("staff_id","branch_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "gyms_slug_key" ON "gyms"("slug");

-- CreateIndex
CREATE INDEX "gyms_status_idx" ON "gyms"("status");

-- CreateIndex
CREATE INDEX "gyms_created_by_id_idx" ON "gyms"("created_by_id");

-- CreateIndex
CREATE UNIQUE INDEX "gym_branches_gym_id_id_key" ON "gym_branches"("gym_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "gym_branches_gym_id_name_key" ON "gym_branches"("gym_id", "name");

-- CreateIndex
CREATE INDEX "gym_staff_user_id_idx" ON "gym_staff"("user_id");

-- CreateIndex
CREATE INDEX "gym_staff_gym_id_role_status_idx" ON "gym_staff"("gym_id", "role", "status");

-- CreateIndex
CREATE UNIQUE INDEX "gym_staff_gym_id_id_key" ON "gym_staff"("gym_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "gym_staff_gym_id_user_id_key" ON "gym_staff"("gym_id", "user_id");

-- CreateIndex
CREATE INDEX "gym_staff_branches_gym_id_branch_id_idx" ON "gym_staff_branches"("gym_id", "branch_id");

-- AddForeignKey
ALTER TABLE "gyms" ADD CONSTRAINT "gyms_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gym_branches" ADD CONSTRAINT "gym_branches_gym_id_fkey" FOREIGN KEY ("gym_id") REFERENCES "gyms"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gym_staff" ADD CONSTRAINT "gym_staff_gym_id_fkey" FOREIGN KEY ("gym_id") REFERENCES "gyms"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gym_staff" ADD CONSTRAINT "gym_staff_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gym_staff" ADD CONSTRAINT "gym_staff_added_by_id_fkey" FOREIGN KEY ("added_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gym_staff_branches" ADD CONSTRAINT "gym_staff_branches_gym_id_staff_id_fkey" FOREIGN KEY ("gym_id", "staff_id") REFERENCES "gym_staff"("gym_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gym_staff_branches" ADD CONSTRAINT "gym_staff_branches_gym_id_branch_id_fkey" FOREIGN KEY ("gym_id", "branch_id") REFERENCES "gym_branches"("gym_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;


-- =============================================================================================
-- Hand-written below this line: CHECK constraints, the application role, and Row-Level Security.
-- =============================================================================================

-- ----- CHECK constraints ---------------------------------------------------------------------

ALTER TABLE "gyms" ADD CONSTRAINT "gyms_slug_format_chk"
    CHECK ("slug" ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND length("slug") BETWEEN 3 AND 60);
ALTER TABLE "gyms" ADD CONSTRAINT "gyms_name_not_blank_chk" CHECK (btrim("name") <> '');
ALTER TABLE "gyms" ADD CONSTRAINT "gyms_email_normalised_chk"
    CHECK ("email" IS NULL OR "email" = lower(btrim("email")));
ALTER TABLE "gyms" ADD CONSTRAINT "gyms_phone_e164_chk"
    CHECK ("phone" IS NULL OR "phone" ~ '^\+[1-9][0-9]{7,14}$');

ALTER TABLE "gym_branches" ADD CONSTRAINT "gym_branches_name_not_blank_chk"
    CHECK (btrim("name") <> '');
ALTER TABLE "gym_branches" ADD CONSTRAINT "gym_branches_country_code_chk"
    CHECK ("country_code" ~ '^[A-Z]{2}$');
ALTER TABLE "gym_branches" ADD CONSTRAINT "gym_branches_phone_e164_chk"
    CHECK ("phone" IS NULL OR "phone" ~ '^\+[1-9][0-9]{7,14}$');

-- A revoked staff row always records when; an active one never does.
ALTER TABLE "gym_staff" ADD CONSTRAINT "gym_staff_revocation_consistent_chk"
    CHECK (("status" = 'REVOKED') = ("revoked_at" IS NOT NULL));

-- ----- Application role ----------------------------------------------------------------------
-- The API must NOT connect as the table owner or a superuser: those bypass Row-Level Security.
-- It connects as a login role that is a member of this group role, which may only read and
-- write rows. The login role itself is created from DATABASE_URL by `npm run db:create-app-user`
-- (no credentials live in migrations). Roles are cluster-wide, hence IF NOT EXISTS.

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gymconnect_app') THEN
        CREATE ROLE gymconnect_app NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
    END IF;
END
$$;

GRANT USAGE ON SCHEMA public TO gymconnect_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO gymconnect_app;
-- Tables created by later migrations (run by the same owner role) get the same grants.
ALTER DEFAULT PRIVILEGES IN SCHEMA public
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO gymconnect_app;

-- The API has no business touching migration history.
DO $$
BEGIN
    IF to_regclass('public._prisma_migrations') IS NOT NULL THEN
        REVOKE ALL ON TABLE "_prisma_migrations" FROM gymconnect_app;
    END IF;
END
$$;

-- ----- Tenant context ------------------------------------------------------------------------
-- The API sets these per transaction with set_config(..., is_local => true), see
-- src/config/tenancy.ts. Unset means NULL, and NULL matches no row: the default is deny.

CREATE FUNCTION app_current_gym_id() RETURNS uuid
    LANGUAGE sql STABLE PARALLEL SAFE
    AS $$ SELECT nullif(current_setting('app.gym_id', true), '')::uuid $$;

CREATE FUNCTION app_current_user_id() RETURNS uuid
    LANGUAGE sql STABLE PARALLEL SAFE
    AS $$ SELECT nullif(current_setting('app.user_id', true), '')::uuid $$;

-- ----- Row-Level Security --------------------------------------------------------------------
-- FORCE applies the policies to the table owner too (superusers still bypass, which is why the
-- API must use gymconnect_app). Every future tenant table repeats this pattern.

ALTER TABLE "gym_branches" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "gym_branches" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "gym_branches"
    USING ("gym_id" = app_current_gym_id())
    WITH CHECK ("gym_id" = app_current_gym_id());

-- Staff rows: the current gym's rows, plus the caller's own rows in any gym (to list "my gyms").
-- Writes are only ever allowed inside the current gym.
ALTER TABLE "gym_staff" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "gym_staff" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "gym_staff"
    USING ("gym_id" = app_current_gym_id() OR "user_id" = app_current_user_id())
    WITH CHECK ("gym_id" = app_current_gym_id());

ALTER TABLE "gym_staff_branches" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "gym_staff_branches" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "gym_staff_branches"
    USING ("gym_id" = app_current_gym_id())
    WITH CHECK ("gym_id" = app_current_gym_id());
