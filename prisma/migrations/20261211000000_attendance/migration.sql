-- CreateEnum
CREATE TYPE "check_in_method" AS ENUM ('DESK', 'QR');

-- AlterTable
ALTER TABLE "member_subscriptions" ADD COLUMN     "allowed_branch_ids" UUID[] DEFAULT ARRAY[]::UUID[];

-- CreateTable
CREATE TABLE "check_ins" (
    "id" UUID NOT NULL,
    "gym_id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "subscription_id" UUID,
    "visit_date" DATE NOT NULL,
    "checked_in_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "method" "check_in_method" NOT NULL,
    "recorded_by_id" UUID,
    "override_code" VARCHAR(40),
    "override_reason" VARCHAR(300),
    "voided_at" TIMESTAMPTZ(3),
    "voided_by_id" UUID,
    "void_reason" VARCHAR(300),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "check_ins_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "check_ins_gym_id_visit_date_idx" ON "check_ins"("gym_id", "visit_date");

-- CreateIndex
CREATE INDEX "check_ins_gym_id_branch_id_visit_date_idx" ON "check_ins"("gym_id", "branch_id", "visit_date");

-- CreateIndex
CREATE INDEX "check_ins_gym_id_member_id_visit_date_idx" ON "check_ins"("gym_id", "member_id", "visit_date");

-- CreateIndex
CREATE INDEX "check_ins_gym_id_subscription_id_idx" ON "check_ins"("gym_id", "subscription_id");

-- CreateIndex
CREATE UNIQUE INDEX "check_ins_gym_id_id_key" ON "check_ins"("gym_id", "id");

-- AddForeignKey
ALTER TABLE "check_ins" ADD CONSTRAINT "check_ins_gym_id_member_id_fkey" FOREIGN KEY ("gym_id", "member_id") REFERENCES "members"("gym_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "check_ins" ADD CONSTRAINT "check_ins_gym_id_branch_id_fkey" FOREIGN KEY ("gym_id", "branch_id") REFERENCES "gym_branches"("gym_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "check_ins" ADD CONSTRAINT "check_ins_gym_id_subscription_id_fkey" FOREIGN KEY ("gym_id", "subscription_id") REFERENCES "member_subscriptions"("gym_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "check_ins" ADD CONSTRAINT "check_ins_recorded_by_id_fkey" FOREIGN KEY ("recorded_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "check_ins" ADD CONSTRAINT "check_ins_voided_by_id_fkey" FOREIGN KEY ("voided_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- =============================================================================================
-- Hand-written below this line: backfill, CHECK constraints, exclusion constraint and RLS.
-- Grants come from the ALTER DEFAULT PRIVILEGES in the Phase 3 migration (same owner role).
-- check_ins.subscription_id is a MATCH SIMPLE composite foreign key: checked only when set, and
-- then it can only point at a subscription of the same gym.
-- =============================================================================================

-- ----- member_subscriptions.allowed_branch_ids ------------------------------------------------
-- Existing subscriptions get their plan's current branch limit (the best record available).
-- Both tables have FORCEd RLS, which applies to this owner role too, so lift it for the update.
ALTER TABLE "member_subscriptions" NO FORCE ROW LEVEL SECURITY;
ALTER TABLE "membership_plan_branches" NO FORCE ROW LEVEL SECURITY;
UPDATE "member_subscriptions" s
   SET "allowed_branch_ids" = b."ids"
  FROM (SELECT "gym_id", "plan_id", array_agg("branch_id" ORDER BY "branch_id") AS "ids"
          FROM "membership_plan_branches"
         GROUP BY "gym_id", "plan_id") b
 WHERE b."gym_id" = s."gym_id" AND b."plan_id" = s."plan_id";
ALTER TABLE "member_subscriptions" FORCE ROW LEVEL SECURITY;
ALTER TABLE "membership_plan_branches" FORCE ROW LEVEL SECURITY;

ALTER TABLE "member_subscriptions" ADD CONSTRAINT "member_subscriptions_allowed_branches_chk"
    CHECK ("allowed_branch_ids" IS NOT NULL AND array_position("allowed_branch_ids", NULL) IS NULL);

-- ----- check_ins ------------------------------------------------------------------------------
ALTER TABLE "check_ins" ADD CONSTRAINT "check_ins_override_consistent_chk"
    CHECK (("override_code" IS NULL) = ("override_reason" IS NULL)
       AND ("override_reason" IS NULL OR char_length(btrim("override_reason")) > 0));
-- Self check-ins are never overrides, and an override is only needed without a valid one.
ALTER TABLE "check_ins" ADD CONSTRAINT "check_ins_qr_no_override_chk"
    CHECK ("method" = 'DESK' OR "override_code" IS NULL);
ALTER TABLE "check_ins" ADD CONSTRAINT "check_ins_subscription_or_override_chk"
    CHECK ("subscription_id" IS NOT NULL OR "override_code" IS NOT NULL);
ALTER TABLE "check_ins" ADD CONSTRAINT "check_ins_void_consistent_chk"
    CHECK (("voided_at" IS NULL) = ("void_reason" IS NULL));

-- At most one live check-in per member per day, whatever the branch (btree_gist from Phase 6a).
-- Concurrent desk and QR check-ins therefore cannot both count against a session limit.
ALTER TABLE "check_ins" ADD CONSTRAINT "check_ins_one_per_day_excl"
    EXCLUDE USING gist ("gym_id" WITH =, "member_id" WITH =, "visit_date" WITH =)
    WHERE ("voided_at" IS NULL);

-- ----- Row-Level Security (tenant isolation; member app reads its own, as in Phase 6a) --------
ALTER TABLE "check_ins" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "check_ins" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "check_ins"
    USING ("gym_id" = app_current_gym_id())
    WITH CHECK ("gym_id" = app_current_gym_id());
CREATE POLICY "member_self_read" ON "check_ins" FOR SELECT
    USING (app_current_gym_id() IS NULL AND EXISTS (
        SELECT 1 FROM "members" m
        WHERE m."gym_id" = "check_ins"."gym_id"
          AND m."id" = "check_ins"."member_id"
          AND m."user_id" = app_current_user_id()));
