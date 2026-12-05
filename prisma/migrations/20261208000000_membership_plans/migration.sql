-- CreateEnum
CREATE TYPE "plan_status" AS ENUM ('ACTIVE', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "plan_duration_unit" AS ENUM ('DAY', 'MONTH');

-- CreateTable
CREATE TABLE "membership_plans" (
    "id" UUID NOT NULL,
    "gym_id" UUID NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "description" VARCHAR(1000),
    "status" "plan_status" NOT NULL DEFAULT 'ACTIVE',
    "duration_value" SMALLINT NOT NULL,
    "duration_unit" "plan_duration_unit" NOT NULL,
    "price_paise" INTEGER NOT NULL,
    "admission_fee_paise" INTEGER NOT NULL DEFAULT 0,
    "gst_rate_bps" SMALLINT NOT NULL DEFAULT 0,
    "session_limit" SMALLINT,
    "pt_sessions_included" SMALLINT NOT NULL DEFAULT 0,
    "freeze_days_allowed" SMALLINT NOT NULL DEFAULT 0,
    "freeze_count_allowed" SMALLINT NOT NULL DEFAULT 0,
    "sort_order" SMALLINT NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "membership_plans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "membership_plan_branches" (
    "gym_id" UUID NOT NULL,
    "plan_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "membership_plan_branches_pkey" PRIMARY KEY ("plan_id","branch_id")
);

-- CreateIndex
CREATE INDEX "membership_plans_gym_id_status_sort_order_idx" ON "membership_plans"("gym_id", "status", "sort_order");

-- CreateIndex
CREATE UNIQUE INDEX "membership_plans_gym_id_id_key" ON "membership_plans"("gym_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "membership_plans_gym_id_name_key" ON "membership_plans"("gym_id", "name");

-- CreateIndex
CREATE INDEX "membership_plan_branches_gym_id_branch_id_idx" ON "membership_plan_branches"("gym_id", "branch_id");

-- AddForeignKey
ALTER TABLE "membership_plans" ADD CONSTRAINT "membership_plans_gym_id_fkey" FOREIGN KEY ("gym_id") REFERENCES "gyms"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "membership_plan_branches" ADD CONSTRAINT "membership_plan_branches_gym_id_plan_id_fkey" FOREIGN KEY ("gym_id", "plan_id") REFERENCES "membership_plans"("gym_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "membership_plan_branches" ADD CONSTRAINT "membership_plan_branches_gym_id_branch_id_fkey" FOREIGN KEY ("gym_id", "branch_id") REFERENCES "gym_branches"("gym_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;


-- =============================================================================================
-- Hand-written below this line: CHECK constraints and Row-Level Security.
-- Grants come from the ALTER DEFAULT PRIVILEGES in the Phase 3 migration (same owner role).
-- Limits mirror src/modules/plans/plans.validation.ts.
-- =============================================================================================

ALTER TABLE "membership_plans" ADD CONSTRAINT "membership_plans_name_not_blank_chk"
    CHECK (char_length(btrim("name")) > 0);
ALTER TABLE "membership_plans" ADD CONSTRAINT "membership_plans_duration_chk"
    CHECK (("duration_unit" = 'DAY' AND "duration_value" BETWEEN 1 AND 3650)
        OR ("duration_unit" = 'MONTH' AND "duration_value" BETWEEN 1 AND 120));
-- Up to Rs 10,00,000 for a plan and Rs 1,00,000 for an admission fee.
ALTER TABLE "membership_plans" ADD CONSTRAINT "membership_plans_price_range_chk"
    CHECK ("price_paise" BETWEEN 0 AND 100000000);
ALTER TABLE "membership_plans" ADD CONSTRAINT "membership_plans_admission_fee_range_chk"
    CHECK ("admission_fee_paise" BETWEEN 0 AND 10000000);
ALTER TABLE "membership_plans" ADD CONSTRAINT "membership_plans_gst_rate_range_chk"
    CHECK ("gst_rate_bps" BETWEEN 0 AND 4000);
ALTER TABLE "membership_plans" ADD CONSTRAINT "membership_plans_session_limit_range_chk"
    CHECK ("session_limit" IS NULL OR "session_limit" BETWEEN 1 AND 10000);
ALTER TABLE "membership_plans" ADD CONSTRAINT "membership_plans_pt_sessions_range_chk"
    CHECK ("pt_sessions_included" BETWEEN 0 AND 1000);
ALTER TABLE "membership_plans" ADD CONSTRAINT "membership_plans_freeze_chk"
    CHECK ("freeze_days_allowed" BETWEEN 0 AND 365
       AND "freeze_count_allowed" BETWEEN 0 AND 52
       AND ("freeze_days_allowed" = 0) = ("freeze_count_allowed" = 0));
ALTER TABLE "membership_plans" ADD CONSTRAINT "membership_plans_sort_order_range_chk"
    CHECK ("sort_order" BETWEEN 0 AND 9999);

-- ----- Row-Level Security (same pattern as Phase 3) -------------------------------------------

ALTER TABLE "membership_plans" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "membership_plans" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "membership_plans"
    USING ("gym_id" = app_current_gym_id())
    WITH CHECK ("gym_id" = app_current_gym_id());

ALTER TABLE "membership_plan_branches" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "membership_plan_branches" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "membership_plan_branches"
    USING ("gym_id" = app_current_gym_id())
    WITH CHECK ("gym_id" = app_current_gym_id());
