-- CreateEnum
CREATE TYPE "payment_kind" AS ENUM ('PAYMENT', 'REFUND');

-- CreateEnum
CREATE TYPE "payment_method" AS ENUM ('CASH', 'UPI', 'CARD', 'BANK_TRANSFER', 'CHEQUE', 'OTHER');

-- AlterTable
ALTER TABLE "gyms" ADD COLUMN     "gstin" CHAR(15),
ADD COLUMN     "legal_name" VARCHAR(200),
ADD COLUMN     "receipt_prefix" VARCHAR(10) NOT NULL DEFAULT 'RCPT';

-- AlterTable
ALTER TABLE "member_subscriptions" ADD COLUMN     "amount_paid_paise" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "pt_credits" ADD COLUMN     "amount_paid_paise" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "payments" (
    "id" UUID NOT NULL,
    "gym_id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "kind" "payment_kind" NOT NULL,
    "subscription_id" UUID,
    "pt_credit_id" UUID,
    "amount_paise" INTEGER NOT NULL,
    "method" "payment_method" NOT NULL,
    "reference" VARCHAR(100),
    "note" VARCHAR(300),
    "paid_at" TIMESTAMPTZ(3) NOT NULL,
    "paid_on" DATE NOT NULL,
    "financial_year" VARCHAR(7) NOT NULL,
    "receipt_number" INTEGER NOT NULL,
    "receipt_no" VARCHAR(40) NOT NULL,
    "issuer_name" VARCHAR(200) NOT NULL,
    "issuer_gstin" CHAR(15),
    "recorded_by_id" UUID,
    "voided_at" TIMESTAMPTZ(3),
    "voided_by_id" UUID,
    "void_reason" VARCHAR(300),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "receipt_sequences" (
    "gym_id" UUID NOT NULL,
    "kind" "payment_kind" NOT NULL,
    "financial_year" VARCHAR(7) NOT NULL,
    "last_number" INTEGER NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "receipt_sequences_pkey" PRIMARY KEY ("gym_id","kind","financial_year")
);

-- CreateIndex
CREATE INDEX "payments_gym_id_paid_on_idx" ON "payments"("gym_id", "paid_on");

-- CreateIndex
CREATE INDEX "payments_gym_id_branch_id_paid_on_idx" ON "payments"("gym_id", "branch_id", "paid_on");

-- CreateIndex
CREATE INDEX "payments_gym_id_member_id_paid_at_idx" ON "payments"("gym_id", "member_id", "paid_at");

-- CreateIndex
CREATE INDEX "payments_gym_id_subscription_id_idx" ON "payments"("gym_id", "subscription_id");

-- CreateIndex
CREATE INDEX "payments_gym_id_pt_credit_id_idx" ON "payments"("gym_id", "pt_credit_id");

-- CreateIndex
CREATE UNIQUE INDEX "payments_gym_id_id_key" ON "payments"("gym_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "payments_gym_id_kind_financial_year_receipt_number_key" ON "payments"("gym_id", "kind", "financial_year", "receipt_number");

-- CreateIndex
CREATE UNIQUE INDEX "member_subscriptions_gym_id_id_member_id_key" ON "member_subscriptions"("gym_id", "id", "member_id");

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_gym_id_member_id_fkey" FOREIGN KEY ("gym_id", "member_id") REFERENCES "members"("gym_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_gym_id_branch_id_fkey" FOREIGN KEY ("gym_id", "branch_id") REFERENCES "gym_branches"("gym_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_gym_id_subscription_id_member_id_fkey" FOREIGN KEY ("gym_id", "subscription_id", "member_id") REFERENCES "member_subscriptions"("gym_id", "id", "member_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_gym_id_pt_credit_id_member_id_fkey" FOREIGN KEY ("gym_id", "pt_credit_id", "member_id") REFERENCES "pt_credits"("gym_id", "id", "member_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_recorded_by_id_fkey" FOREIGN KEY ("recorded_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_voided_by_id_fkey" FOREIGN KEY ("voided_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "receipt_sequences" ADD CONSTRAINT "receipt_sequences_gym_id_fkey" FOREIGN KEY ("gym_id") REFERENCES "gyms"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- =============================================================================================
-- Hand-written below this line: CHECK constraints and Row-Level Security.
-- Grants come from the ALTER DEFAULT PRIVILEGES in the Phase 3 migration (same owner role).
-- payments.subscription_id / pt_credit_id are MATCH SIMPLE composite foreign keys including the
-- member: checked only when set, and then only a sale of the same gym and member fits.
-- Existing sales start with amount_paid_paise = 0 (nothing was recorded before this phase).
-- =============================================================================================

ALTER TABLE "gyms" ADD CONSTRAINT "gyms_billing_chk"
    CHECK ("receipt_prefix" ~ '^[A-Z0-9]{1,10}$'
       AND ("gstin" IS NULL OR "gstin" ~ '^[0-9]{2}[A-Z0-9]{13}$')
       AND ("legal_name" IS NULL OR char_length(btrim("legal_name")) > 0));

-- The balance can never go below zero or above the sale's total, whatever the application does.
ALTER TABLE "member_subscriptions" ADD CONSTRAINT "member_subscriptions_amount_paid_chk"
    CHECK ("amount_paid_paise" BETWEEN 0 AND "total_paise");
ALTER TABLE "pt_credits" ADD CONSTRAINT "pt_credits_amount_paid_chk"
    CHECK ("amount_paid_paise" BETWEEN 0 AND "total_paise");

ALTER TABLE "payments" ADD CONSTRAINT "payments_one_sale_chk"
    CHECK (num_nonnulls("subscription_id", "pt_credit_id") = 1);
ALTER TABLE "payments" ADD CONSTRAINT "payments_amount_chk"
    CHECK ("amount_paise" BETWEEN 1 AND 100000000);
ALTER TABLE "payments" ADD CONSTRAINT "payments_refund_reason_chk"
    CHECK ("kind" = 'PAYMENT' OR char_length(btrim(coalesce("note", ''))) > 0);
ALTER TABLE "payments" ADD CONSTRAINT "payments_receipt_chk"
    CHECK ("receipt_number" > 0
       AND "financial_year" ~ '^[0-9]{4}-[0-9]{2}$'
       AND char_length("receipt_no") > 0
       AND ("issuer_gstin" IS NULL OR "issuer_gstin" ~ '^[0-9]{2}[A-Z0-9]{13}$'));
ALTER TABLE "payments" ADD CONSTRAINT "payments_void_consistent_chk"
    CHECK (("voided_at" IS NULL) = ("void_reason" IS NULL));

ALTER TABLE "receipt_sequences" ADD CONSTRAINT "receipt_sequences_positive_chk"
    CHECK ("last_number" > 0 AND "financial_year" ~ '^[0-9]{4}-[0-9]{2}$');

-- ----- Row-Level Security --------------------------------------------------------------------
ALTER TABLE "payments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "payments" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "payments"
    USING ("gym_id" = app_current_gym_id())
    WITH CHECK ("gym_id" = app_current_gym_id());
CREATE POLICY "member_self_read" ON "payments" FOR SELECT
    USING (app_current_gym_id() IS NULL AND EXISTS (
        SELECT 1 FROM "members" m
        WHERE m."gym_id" = "payments"."gym_id"
          AND m."id" = "payments"."member_id"
          AND m."user_id" = app_current_user_id()));

ALTER TABLE "receipt_sequences" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "receipt_sequences" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "receipt_sequences"
    USING ("gym_id" = app_current_gym_id())
    WITH CHECK ("gym_id" = app_current_gym_id());
