-- CreateEnum
CREATE TYPE "pt_credit_source" AS ENUM ('PACKAGE', 'PLAN');

-- AlterTable
ALTER TABLE "members" ADD COLUMN     "assigned_trainer_staff_id" UUID;

-- CreateTable
CREATE TABLE "pt_packages" (
    "id" UUID NOT NULL,
    "gym_id" UUID NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "description" VARCHAR(1000),
    "session_count" SMALLINT NOT NULL,
    "validity_days" SMALLINT NOT NULL,
    "price_paise" INTEGER NOT NULL,
    "gst_rate_bps" SMALLINT NOT NULL DEFAULT 0,
    "status" "plan_status" NOT NULL DEFAULT 'ACTIVE',
    "sort_order" SMALLINT NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "pt_packages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pt_credits" (
    "id" UUID NOT NULL,
    "gym_id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "trainer_staff_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "source" "pt_credit_source" NOT NULL,
    "package_id" UUID,
    "subscription_id" UUID,
    "name" VARCHAR(100) NOT NULL,
    "sessions_total" SMALLINT NOT NULL,
    "sessions_used" SMALLINT NOT NULL DEFAULT 0,
    "start_date" DATE,
    "end_date" DATE,
    "price_paise" INTEGER NOT NULL DEFAULT 0,
    "discount_paise" INTEGER NOT NULL DEFAULT 0,
    "discount_reason" VARCHAR(200),
    "total_paise" INTEGER NOT NULL DEFAULT 0,
    "gst_rate_bps" SMALLINT NOT NULL DEFAULT 0,
    "sold_by_id" UUID,
    "cancelled_at" TIMESTAMPTZ(3),
    "cancelled_by_id" UUID,
    "cancel_reason" VARCHAR(500),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "pt_credits_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pt_sessions" (
    "id" UUID NOT NULL,
    "gym_id" UUID NOT NULL,
    "credit_id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "trainer_staff_id" UUID NOT NULL,
    "session_date" DATE NOT NULL,
    "notes" VARCHAR(1000),
    "logged_by_id" UUID,
    "voided_at" TIMESTAMPTZ(3),
    "voided_by_id" UUID,
    "void_reason" VARCHAR(300),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "pt_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "pt_packages_gym_id_status_sort_order_idx" ON "pt_packages"("gym_id", "status", "sort_order");

-- CreateIndex
CREATE UNIQUE INDEX "pt_packages_gym_id_id_key" ON "pt_packages"("gym_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "pt_packages_gym_id_name_key" ON "pt_packages"("gym_id", "name");

-- CreateIndex
CREATE INDEX "pt_credits_gym_id_member_id_idx" ON "pt_credits"("gym_id", "member_id");

-- CreateIndex
CREATE INDEX "pt_credits_gym_id_trainer_staff_id_idx" ON "pt_credits"("gym_id", "trainer_staff_id");

-- CreateIndex
CREATE UNIQUE INDEX "pt_credits_gym_id_id_key" ON "pt_credits"("gym_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "pt_credits_gym_id_id_member_id_key" ON "pt_credits"("gym_id", "id", "member_id");

-- CreateIndex
CREATE UNIQUE INDEX "pt_credits_gym_id_subscription_id_key" ON "pt_credits"("gym_id", "subscription_id");

-- CreateIndex
CREATE INDEX "pt_sessions_gym_id_credit_id_session_date_idx" ON "pt_sessions"("gym_id", "credit_id", "session_date");

-- CreateIndex
CREATE INDEX "pt_sessions_gym_id_trainer_staff_id_session_date_idx" ON "pt_sessions"("gym_id", "trainer_staff_id", "session_date");

-- CreateIndex
CREATE INDEX "pt_sessions_gym_id_member_id_idx" ON "pt_sessions"("gym_id", "member_id");

-- CreateIndex
CREATE INDEX "members_gym_id_assigned_trainer_staff_id_idx" ON "members"("gym_id", "assigned_trainer_staff_id");

-- AddForeignKey
ALTER TABLE "members" ADD CONSTRAINT "members_gym_id_assigned_trainer_staff_id_fkey" FOREIGN KEY ("gym_id", "assigned_trainer_staff_id") REFERENCES "gym_staff"("gym_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pt_packages" ADD CONSTRAINT "pt_packages_gym_id_fkey" FOREIGN KEY ("gym_id") REFERENCES "gyms"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pt_credits" ADD CONSTRAINT "pt_credits_gym_id_member_id_fkey" FOREIGN KEY ("gym_id", "member_id") REFERENCES "members"("gym_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pt_credits" ADD CONSTRAINT "pt_credits_gym_id_trainer_staff_id_fkey" FOREIGN KEY ("gym_id", "trainer_staff_id") REFERENCES "gym_staff"("gym_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pt_credits" ADD CONSTRAINT "pt_credits_gym_id_branch_id_fkey" FOREIGN KEY ("gym_id", "branch_id") REFERENCES "gym_branches"("gym_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pt_credits" ADD CONSTRAINT "pt_credits_gym_id_package_id_fkey" FOREIGN KEY ("gym_id", "package_id") REFERENCES "pt_packages"("gym_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pt_credits" ADD CONSTRAINT "pt_credits_gym_id_subscription_id_fkey" FOREIGN KEY ("gym_id", "subscription_id") REFERENCES "member_subscriptions"("gym_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pt_credits" ADD CONSTRAINT "pt_credits_sold_by_id_fkey" FOREIGN KEY ("sold_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pt_credits" ADD CONSTRAINT "pt_credits_cancelled_by_id_fkey" FOREIGN KEY ("cancelled_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pt_sessions" ADD CONSTRAINT "pt_sessions_gym_id_credit_id_member_id_fkey" FOREIGN KEY ("gym_id", "credit_id", "member_id") REFERENCES "pt_credits"("gym_id", "id", "member_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pt_sessions" ADD CONSTRAINT "pt_sessions_gym_id_trainer_staff_id_fkey" FOREIGN KEY ("gym_id", "trainer_staff_id") REFERENCES "gym_staff"("gym_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pt_sessions" ADD CONSTRAINT "pt_sessions_logged_by_id_fkey" FOREIGN KEY ("logged_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pt_sessions" ADD CONSTRAINT "pt_sessions_voided_by_id_fkey" FOREIGN KEY ("voided_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- =============================================================================================
-- Hand-written below this line: CHECK constraints and Row-Level Security.
-- Grants come from the ALTER DEFAULT PRIVILEGES in the Phase 3 migration (same owner role).
-- The composite foreign keys with a nullable column (members.assigned_trainer_staff_id,
-- pt_credits.package_id / subscription_id) are MATCH SIMPLE: checked only when that column is
-- set, and then they can only point at rows of the same gym.
-- =============================================================================================

ALTER TABLE "pt_packages" ADD CONSTRAINT "pt_packages_name_not_blank_chk"
    CHECK (char_length(btrim("name")) > 0);
ALTER TABLE "pt_packages" ADD CONSTRAINT "pt_packages_ranges_chk"
    CHECK ("session_count" BETWEEN 1 AND 500
       AND "validity_days" BETWEEN 1 AND 730
       AND "price_paise" BETWEEN 0 AND 100000000
       AND "gst_rate_bps" BETWEEN 0 AND 4000
       AND "sort_order" BETWEEN 0 AND 9999);

ALTER TABLE "pt_credits" ADD CONSTRAINT "pt_credits_sessions_chk"
    CHECK ("sessions_total" BETWEEN 1 AND 1000
       AND "sessions_used" BETWEEN 0 AND "sessions_total");
ALTER TABLE "pt_credits" ADD CONSTRAINT "pt_credits_source_shape_chk"
    CHECK (("source" = 'PACKAGE'
                AND "package_id" IS NOT NULL AND "subscription_id" IS NULL
                AND "start_date" IS NOT NULL AND "end_date" >= "start_date")
        OR ("source" = 'PLAN'
                AND "subscription_id" IS NOT NULL AND "package_id" IS NULL
                AND "start_date" IS NULL AND "end_date" IS NULL
                AND "price_paise" = 0 AND "discount_paise" = 0));
ALTER TABLE "pt_credits" ADD CONSTRAINT "pt_credits_money_chk"
    CHECK ("price_paise" BETWEEN 0 AND 100000000
       AND "discount_paise" BETWEEN 0 AND "price_paise"
       AND "total_paise" = "price_paise" - "discount_paise"
       AND "gst_rate_bps" BETWEEN 0 AND 4000
       AND ("discount_paise" = 0 OR "discount_reason" IS NOT NULL));
ALTER TABLE "pt_credits" ADD CONSTRAINT "pt_credits_cancel_consistent_chk"
    CHECK (("cancelled_at" IS NULL) = ("cancel_reason" IS NULL));

ALTER TABLE "pt_sessions" ADD CONSTRAINT "pt_sessions_void_consistent_chk"
    CHECK (("voided_at" IS NULL) = ("void_reason" IS NULL));

-- ----- Row-Level Security (tenant isolation; member app reads its own, as in Phase 6a) --------

ALTER TABLE "pt_packages" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "pt_packages" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "pt_packages"
    USING ("gym_id" = app_current_gym_id())
    WITH CHECK ("gym_id" = app_current_gym_id());

ALTER TABLE "pt_credits" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "pt_credits" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "pt_credits"
    USING ("gym_id" = app_current_gym_id())
    WITH CHECK ("gym_id" = app_current_gym_id());
CREATE POLICY "member_self_read" ON "pt_credits" FOR SELECT
    USING (app_current_gym_id() IS NULL AND EXISTS (
        SELECT 1 FROM "members" m
        WHERE m."gym_id" = "pt_credits"."gym_id"
          AND m."id" = "pt_credits"."member_id"
          AND m."user_id" = app_current_user_id()));

ALTER TABLE "pt_sessions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "pt_sessions" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "pt_sessions"
    USING ("gym_id" = app_current_gym_id())
    WITH CHECK ("gym_id" = app_current_gym_id());
CREATE POLICY "member_self_read" ON "pt_sessions" FOR SELECT
    USING (app_current_gym_id() IS NULL AND EXISTS (
        SELECT 1 FROM "members" m
        WHERE m."gym_id" = "pt_sessions"."gym_id"
          AND m."id" = "pt_sessions"."member_id"
          AND m."user_id" = app_current_user_id()));
