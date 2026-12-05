-- CreateEnum
CREATE TYPE "member_gender" AS ENUM ('MALE', 'FEMALE', 'OTHER');

-- CreateEnum
CREATE TYPE "member_status" AS ENUM ('ACTIVE', 'ARCHIVED');

-- CreateTable
CREATE TABLE "members" (
    "id" UUID NOT NULL,
    "gym_id" UUID NOT NULL,
    "member_number" INTEGER NOT NULL,
    "home_branch_id" UUID NOT NULL,
    "full_name" VARCHAR(100) NOT NULL,
    "phone" VARCHAR(16) NOT NULL,
    "email" VARCHAR(254),
    "gender" "member_gender",
    "date_of_birth" DATE,
    "address" VARCHAR(300),
    "emergency_contact_name" VARCHAR(100),
    "emergency_contact_phone" VARCHAR(16),
    "notes" VARCHAR(2000),
    "joined_on" DATE NOT NULL,
    "status" "member_status" NOT NULL DEFAULT 'ACTIVE',
    "archived_at" TIMESTAMPTZ(3),
    "user_id" UUID,
    "linked_at" TIMESTAMPTZ(3),
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "members_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "member_subscriptions" (
    "id" UUID NOT NULL,
    "gym_id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "plan_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "plan_name" VARCHAR(100) NOT NULL,
    "duration_value" SMALLINT NOT NULL,
    "duration_unit" "plan_duration_unit" NOT NULL,
    "session_limit" SMALLINT,
    "pt_sessions_included" SMALLINT NOT NULL,
    "freeze_days_allowed" SMALLINT NOT NULL,
    "freeze_count_allowed" SMALLINT NOT NULL,
    "price_paise" INTEGER NOT NULL,
    "admission_fee_paise" INTEGER NOT NULL,
    "discount_paise" INTEGER NOT NULL DEFAULT 0,
    "discount_reason" VARCHAR(200),
    "total_paise" INTEGER NOT NULL,
    "gst_rate_bps" SMALLINT NOT NULL,
    "start_date" DATE NOT NULL,
    "base_end_date" DATE NOT NULL,
    "end_date" DATE NOT NULL,
    "sold_by_id" UUID,
    "cancelled_at" TIMESTAMPTZ(3),
    "cancelled_by_id" UUID,
    "cancel_reason" VARCHAR(500),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "member_subscriptions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "subscription_freezes" (
    "id" UUID NOT NULL,
    "gym_id" UUID NOT NULL,
    "subscription_id" UUID NOT NULL,
    "start_date" DATE NOT NULL,
    "end_date" DATE NOT NULL,
    "reason" VARCHAR(200),
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "subscription_freezes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "members_gym_id_home_branch_id_idx" ON "members"("gym_id", "home_branch_id");

-- CreateIndex
CREATE INDEX "members_gym_id_phone_idx" ON "members"("gym_id", "phone");

-- CreateIndex
CREATE INDEX "members_gym_id_full_name_idx" ON "members"("gym_id", "full_name");

-- CreateIndex
CREATE INDEX "members_user_id_idx" ON "members"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "members_gym_id_id_key" ON "members"("gym_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "members_gym_id_member_number_key" ON "members"("gym_id", "member_number");

-- CreateIndex
CREATE UNIQUE INDEX "members_gym_id_user_id_key" ON "members"("gym_id", "user_id");

-- CreateIndex
CREATE INDEX "member_subscriptions_gym_id_member_id_start_date_idx" ON "member_subscriptions"("gym_id", "member_id", "start_date");

-- CreateIndex
CREATE INDEX "member_subscriptions_gym_id_end_date_idx" ON "member_subscriptions"("gym_id", "end_date");

-- CreateIndex
CREATE INDEX "member_subscriptions_gym_id_plan_id_idx" ON "member_subscriptions"("gym_id", "plan_id");

-- CreateIndex
CREATE UNIQUE INDEX "member_subscriptions_gym_id_id_key" ON "member_subscriptions"("gym_id", "id");

-- CreateIndex
CREATE INDEX "subscription_freezes_gym_id_subscription_id_start_date_idx" ON "subscription_freezes"("gym_id", "subscription_id", "start_date");

-- AddForeignKey
ALTER TABLE "members" ADD CONSTRAINT "members_gym_id_fkey" FOREIGN KEY ("gym_id") REFERENCES "gyms"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "members" ADD CONSTRAINT "members_gym_id_home_branch_id_fkey" FOREIGN KEY ("gym_id", "home_branch_id") REFERENCES "gym_branches"("gym_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "members" ADD CONSTRAINT "members_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "members" ADD CONSTRAINT "members_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "member_subscriptions" ADD CONSTRAINT "member_subscriptions_gym_id_member_id_fkey" FOREIGN KEY ("gym_id", "member_id") REFERENCES "members"("gym_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "member_subscriptions" ADD CONSTRAINT "member_subscriptions_gym_id_plan_id_fkey" FOREIGN KEY ("gym_id", "plan_id") REFERENCES "membership_plans"("gym_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "member_subscriptions" ADD CONSTRAINT "member_subscriptions_gym_id_branch_id_fkey" FOREIGN KEY ("gym_id", "branch_id") REFERENCES "gym_branches"("gym_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "member_subscriptions" ADD CONSTRAINT "member_subscriptions_sold_by_id_fkey" FOREIGN KEY ("sold_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "member_subscriptions" ADD CONSTRAINT "member_subscriptions_cancelled_by_id_fkey" FOREIGN KEY ("cancelled_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subscription_freezes" ADD CONSTRAINT "subscription_freezes_gym_id_subscription_id_fkey" FOREIGN KEY ("gym_id", "subscription_id") REFERENCES "member_subscriptions"("gym_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subscription_freezes" ADD CONSTRAINT "subscription_freezes_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- =============================================================================================
-- Hand-written below this line: CHECK constraints, overlap exclusion and Row-Level Security.
-- Grants come from the ALTER DEFAULT PRIVILEGES in the Phase 3 migration (same owner role).
-- =============================================================================================

-- ----- members ---------------------------------------------------------------------------------

ALTER TABLE "members" ADD CONSTRAINT "members_member_number_positive_chk"
    CHECK ("member_number" > 0);
ALTER TABLE "members" ADD CONSTRAINT "members_full_name_not_blank_chk"
    CHECK (char_length(btrim("full_name")) > 0);
ALTER TABLE "members" ADD CONSTRAINT "members_phone_e164_chk"
    CHECK ("phone" ~ '^\+[1-9][0-9]{7,14}$');
ALTER TABLE "members" ADD CONSTRAINT "members_email_normalized_chk"
    CHECK ("email" IS NULL OR "email" = lower(btrim("email")));
ALTER TABLE "members" ADD CONSTRAINT "members_emergency_phone_e164_chk"
    CHECK ("emergency_contact_phone" IS NULL OR "emergency_contact_phone" ~ '^\+[1-9][0-9]{7,14}$');
ALTER TABLE "members" ADD CONSTRAINT "members_date_of_birth_range_chk"
    CHECK ("date_of_birth" IS NULL OR "date_of_birth" >= DATE '1900-01-01');
ALTER TABLE "members" ADD CONSTRAINT "members_archived_consistent_chk"
    CHECK (("status" = 'ARCHIVED') = ("archived_at" IS NOT NULL));

-- ----- member_subscriptions --------------------------------------------------------------------

ALTER TABLE "member_subscriptions" ADD CONSTRAINT "member_subscriptions_duration_chk"
    CHECK (("duration_unit" = 'DAY' AND "duration_value" BETWEEN 1 AND 3650)
        OR ("duration_unit" = 'MONTH' AND "duration_value" BETWEEN 1 AND 120));
ALTER TABLE "member_subscriptions" ADD CONSTRAINT "member_subscriptions_allowances_chk"
    CHECK (("session_limit" IS NULL OR "session_limit" BETWEEN 1 AND 10000)
       AND "pt_sessions_included" BETWEEN 0 AND 1000
       AND "freeze_days_allowed" BETWEEN 0 AND 365
       AND "freeze_count_allowed" BETWEEN 0 AND 52);
ALTER TABLE "member_subscriptions" ADD CONSTRAINT "member_subscriptions_money_chk"
    CHECK ("price_paise" BETWEEN 0 AND 100000000
       AND "admission_fee_paise" BETWEEN 0 AND 10000000
       AND "discount_paise" BETWEEN 0 AND "price_paise" + "admission_fee_paise"
       AND "total_paise" = "price_paise" + "admission_fee_paise" - "discount_paise"
       AND "gst_rate_bps" BETWEEN 0 AND 4000);
ALTER TABLE "member_subscriptions" ADD CONSTRAINT "member_subscriptions_discount_reason_chk"
    CHECK ("discount_paise" = 0 OR "discount_reason" IS NOT NULL);
ALTER TABLE "member_subscriptions" ADD CONSTRAINT "member_subscriptions_dates_ordered_chk"
    CHECK ("start_date" <= "base_end_date" AND "base_end_date" <= "end_date");
ALTER TABLE "member_subscriptions" ADD CONSTRAINT "member_subscriptions_cancel_consistent_chk"
    CHECK (("cancelled_at" IS NULL) = ("cancel_reason" IS NULL));

-- A member never holds two live subscriptions for the same day. The API checks this too (under a
-- row lock on the member); the constraint is the guarantee. btree_gist is a trusted extension.
CREATE EXTENSION IF NOT EXISTS btree_gist;
ALTER TABLE "member_subscriptions" ADD CONSTRAINT "member_subscriptions_no_overlap_excl"
    EXCLUDE USING gist ("gym_id" WITH =, "member_id" WITH =,
                        daterange("start_date", "end_date", '[]') WITH &&)
    WHERE ("cancelled_at" IS NULL);

-- ----- subscription_freezes --------------------------------------------------------------------

ALTER TABLE "subscription_freezes" ADD CONSTRAINT "subscription_freezes_dates_ordered_chk"
    CHECK ("start_date" <= "end_date" AND "end_date" - "start_date" < 365);

-- ----- Row-Level Security ----------------------------------------------------------------------
-- tenant_isolation: the usual gym-scoped policy (staff, inside withTenant()).
-- member_self_read: the member app (withUserContext(), so app.gym_id is unset) may READ the
-- signed-in user's own member rows, their subscriptions and freezes, and the branches of gyms
-- they belong to. Never applies inside a gym context, and never allows writes.

ALTER TABLE "members" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "members" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "members"
    USING ("gym_id" = app_current_gym_id())
    WITH CHECK ("gym_id" = app_current_gym_id());
CREATE POLICY "member_self_read" ON "members" FOR SELECT
    USING (app_current_gym_id() IS NULL AND "user_id" = app_current_user_id());

ALTER TABLE "member_subscriptions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "member_subscriptions" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "member_subscriptions"
    USING ("gym_id" = app_current_gym_id())
    WITH CHECK ("gym_id" = app_current_gym_id());
CREATE POLICY "member_self_read" ON "member_subscriptions" FOR SELECT
    USING (app_current_gym_id() IS NULL AND EXISTS (
        SELECT 1 FROM "members" m
        WHERE m."gym_id" = "member_subscriptions"."gym_id"
          AND m."id" = "member_subscriptions"."member_id"
          AND m."user_id" = app_current_user_id()));

ALTER TABLE "subscription_freezes" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "subscription_freezes" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "subscription_freezes"
    USING ("gym_id" = app_current_gym_id())
    WITH CHECK ("gym_id" = app_current_gym_id());
CREATE POLICY "member_self_read" ON "subscription_freezes" FOR SELECT
    USING (app_current_gym_id() IS NULL AND EXISTS (
        SELECT 1 FROM "member_subscriptions" s
        JOIN "members" m ON m."gym_id" = s."gym_id" AND m."id" = s."member_id"
        WHERE s."gym_id" = "subscription_freezes"."gym_id"
          AND s."id" = "subscription_freezes"."subscription_id"
          AND m."user_id" = app_current_user_id()));

CREATE POLICY "member_self_read" ON "gym_branches" FOR SELECT
    USING (app_current_gym_id() IS NULL AND "gym_id" IN (
        SELECT m."gym_id" FROM "members" m WHERE m."user_id" = app_current_user_id()));
