-- Phase 12: platform subscriptions. Tiers (platform_plans), each gym's trial and grace
-- (platform_subscriptions), GST invoices from the platform to gyms (platform_invoices) with a
-- gapless number per financial year, and owners' requests to change tier.
--
-- Note: the three new notification_type values are not used anywhere in this migration (a new
-- enum value cannot be used in the transaction that adds it).

-- CreateEnum
CREATE TYPE "platform_feature" AS ENUM ('REPORTS', 'REPORT_EXPORT', 'SELF_CHECK_IN', 'PUSH_NOTIFICATIONS');

-- CreateEnum
CREATE TYPE "platform_plan_status" AS ENUM ('ACTIVE', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "billing_cycle" AS ENUM ('MONTHLY', 'YEARLY');

-- CreateEnum
CREATE TYPE "platform_invoice_status" AS ENUM ('OPEN', 'PAID', 'VOID');

-- CreateEnum
CREATE TYPE "platform_plan_request_status" AS ENUM ('OPEN', 'FULFILLED', 'DECLINED', 'CANCELLED');

-- AlterEnum


ALTER TYPE "notification_type" ADD VALUE 'PLATFORM_INVOICE';
ALTER TYPE "notification_type" ADD VALUE 'PLATFORM_PAYMENT';
ALTER TYPE "notification_type" ADD VALUE 'PLATFORM_BILLING_ALERT';

-- CreateTable
CREATE TABLE "platform_plans" (
    "id" UUID NOT NULL,
    "code" VARCHAR(40) NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "description" VARCHAR(500),
    "status" "platform_plan_status" NOT NULL DEFAULT 'ACTIVE',
    "is_public" BOOLEAN NOT NULL DEFAULT true,
    "is_trial_default" BOOLEAN NOT NULL DEFAULT false,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "max_branches" INTEGER,
    "max_active_members" INTEGER,
    "max_staff" INTEGER,
    "features" "platform_feature"[] DEFAULT ARRAY[]::"platform_feature"[],
    "monthly_price_paise" INTEGER NOT NULL,
    "yearly_price_paise" INTEGER,
    "gst_rate_bps" INTEGER NOT NULL DEFAULT 1800,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "platform_plans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "platform_subscriptions" (
    "gym_id" UUID NOT NULL,
    "trial_plan_id" UUID NOT NULL,
    "trial_start_on" DATE NOT NULL,
    "trial_end_on" DATE NOT NULL,
    "grace_days" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "platform_subscriptions_pkey" PRIMARY KEY ("gym_id")
);

-- CreateTable
CREATE TABLE "platform_invoices" (
    "id" UUID NOT NULL,
    "gym_id" UUID NOT NULL,
    "plan_id" UUID NOT NULL,
    "plan_name" VARCHAR(80) NOT NULL,
    "billing_cycle" "billing_cycle" NOT NULL,
    "period_start" DATE NOT NULL,
    "period_end" DATE NOT NULL,
    "financial_year" VARCHAR(7) NOT NULL,
    "invoice_number" INTEGER NOT NULL,
    "invoice_no" VARCHAR(40) NOT NULL,
    "list_price_paise" INTEGER NOT NULL,
    "discount_paise" INTEGER NOT NULL DEFAULT 0,
    "discount_reason" VARCHAR(300),
    "total_paise" INTEGER NOT NULL,
    "gst_rate_bps" INTEGER NOT NULL,
    "taxable_paise" INTEGER NOT NULL,
    "gst_paise" INTEGER NOT NULL,
    "seller_name" VARCHAR(200) NOT NULL,
    "seller_gstin" CHAR(15),
    "buyer_name" VARCHAR(200) NOT NULL,
    "buyer_gstin" CHAR(15),
    "issued_on" DATE NOT NULL,
    "due_on" DATE NOT NULL,
    "status" "platform_invoice_status" NOT NULL DEFAULT 'OPEN',
    "auto_renewal" BOOLEAN NOT NULL DEFAULT false,
    "issued_by_id" UUID,
    "paid_on" DATE,
    "paid_at" TIMESTAMPTZ(3),
    "payment_method" "payment_method",
    "payment_reference" VARCHAR(100),
    "payment_recorded_by_id" UUID,
    "voided_at" TIMESTAMPTZ(3),
    "voided_by_id" UUID,
    "void_reason" VARCHAR(300),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "platform_invoices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "platform_invoice_sequences" (
    "financial_year" VARCHAR(7) NOT NULL,
    "last_number" INTEGER NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "platform_invoice_sequences_pkey" PRIMARY KEY ("financial_year")
);

-- CreateTable
CREATE TABLE "platform_plan_requests" (
    "id" UUID NOT NULL,
    "gym_id" UUID NOT NULL,
    "plan_id" UUID NOT NULL,
    "billing_cycle" "billing_cycle" NOT NULL,
    "note" VARCHAR(500),
    "status" "platform_plan_request_status" NOT NULL DEFAULT 'OPEN',
    "requested_by_id" UUID,
    "handled_by_id" UUID,
    "handled_at" TIMESTAMPTZ(3),
    "decline_reason" VARCHAR(300),
    "invoice_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "platform_plan_requests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "platform_plans_code_key" ON "platform_plans"("code");

-- CreateIndex
CREATE UNIQUE INDEX "platform_plans_name_key" ON "platform_plans"("name");

-- CreateIndex
CREATE INDEX "platform_plans_status_sort_order_idx" ON "platform_plans"("status", "sort_order");

-- CreateIndex
CREATE INDEX "platform_subscriptions_trial_plan_id_idx" ON "platform_subscriptions"("trial_plan_id");

-- CreateIndex
CREATE UNIQUE INDEX "platform_invoices_invoice_no_key" ON "platform_invoices"("invoice_no");

-- CreateIndex
CREATE INDEX "platform_invoices_gym_id_status_period_end_idx" ON "platform_invoices"("gym_id", "status", "period_end");

-- CreateIndex
CREATE INDEX "platform_invoices_gym_id_issued_on_idx" ON "platform_invoices"("gym_id", "issued_on");

-- CreateIndex
CREATE INDEX "platform_invoices_status_due_on_idx" ON "platform_invoices"("status", "due_on");

-- CreateIndex
CREATE INDEX "platform_invoices_plan_id_idx" ON "platform_invoices"("plan_id");

-- CreateIndex
CREATE UNIQUE INDEX "platform_invoices_financial_year_invoice_number_key" ON "platform_invoices"("financial_year", "invoice_number");

-- CreateIndex
CREATE INDEX "platform_plan_requests_gym_id_created_at_idx" ON "platform_plan_requests"("gym_id", "created_at");

-- CreateIndex
CREATE INDEX "platform_plan_requests_status_created_at_idx" ON "platform_plan_requests"("status", "created_at");

-- CreateIndex
CREATE INDEX "platform_plan_requests_plan_id_idx" ON "platform_plan_requests"("plan_id");

-- CreateIndex
CREATE INDEX "platform_plan_requests_invoice_id_idx" ON "platform_plan_requests"("invoice_id");

-- AddForeignKey
ALTER TABLE "platform_subscriptions" ADD CONSTRAINT "platform_subscriptions_gym_id_fkey" FOREIGN KEY ("gym_id") REFERENCES "gyms"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "platform_subscriptions" ADD CONSTRAINT "platform_subscriptions_trial_plan_id_fkey" FOREIGN KEY ("trial_plan_id") REFERENCES "platform_plans"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "platform_invoices" ADD CONSTRAINT "platform_invoices_gym_id_fkey" FOREIGN KEY ("gym_id") REFERENCES "gyms"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "platform_invoices" ADD CONSTRAINT "platform_invoices_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "platform_plans"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "platform_invoices" ADD CONSTRAINT "platform_invoices_issued_by_id_fkey" FOREIGN KEY ("issued_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "platform_invoices" ADD CONSTRAINT "platform_invoices_payment_recorded_by_id_fkey" FOREIGN KEY ("payment_recorded_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "platform_invoices" ADD CONSTRAINT "platform_invoices_voided_by_id_fkey" FOREIGN KEY ("voided_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "platform_plan_requests" ADD CONSTRAINT "platform_plan_requests_gym_id_fkey" FOREIGN KEY ("gym_id") REFERENCES "gyms"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "platform_plan_requests" ADD CONSTRAINT "platform_plan_requests_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "platform_plans"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "platform_plan_requests" ADD CONSTRAINT "platform_plan_requests_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "platform_invoices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "platform_plan_requests" ADD CONSTRAINT "platform_plan_requests_requested_by_id_fkey" FOREIGN KEY ("requested_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "platform_plan_requests" ADD CONSTRAINT "platform_plan_requests_handled_by_id_fkey" FOREIGN KEY ("handled_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Hand-written below this line: CHECK constraints, seed tiers, backfill, Row-Level Security.

-- ----- Tiers ---------------------------------------------------------------------------------
ALTER TABLE "platform_plans" ADD CONSTRAINT "platform_plans_chk"
    CHECK ("code" ~ '^[a-z0-9]([a-z0-9-]{0,38}[a-z0-9])?$'
       AND char_length(btrim("name")) BETWEEN 2 AND 80
       AND "features" IS NOT NULL
       AND ("max_branches" IS NULL OR "max_branches" BETWEEN 1 AND 10000)
       AND ("max_active_members" IS NULL OR "max_active_members" BETWEEN 1 AND 10000000)
       AND ("max_staff" IS NULL OR "max_staff" BETWEEN 1 AND 100000)
       AND "monthly_price_paise" BETWEEN 0 AND 100000000
       AND ("yearly_price_paise" IS NULL OR "yearly_price_paise" BETWEEN 0 AND 1000000000)
       AND "gst_rate_bps" BETWEEN 0 AND 2800
       AND "sort_order" BETWEEN -1000 AND 1000
       -- The trial tier must be on sale.
       AND (NOT "is_trial_default" OR "status" = 'ACTIVE'));
-- At most one trial tier.
ALTER TABLE "platform_plans" ADD CONSTRAINT "platform_plans_one_trial_default_excl"
    EXCLUDE USING btree ("is_trial_default" WITH =) WHERE ("is_trial_default");

-- ----- Trials --------------------------------------------------------------------------------
ALTER TABLE "platform_subscriptions" ADD CONSTRAINT "platform_subscriptions_chk"
    CHECK ("trial_end_on" >= "trial_start_on" - 1
       AND "trial_end_on" <= "trial_start_on" + 366
       AND "grace_days" BETWEEN 0 AND 90);

-- ----- Invoices ------------------------------------------------------------------------------
ALTER TABLE "platform_invoices" ADD CONSTRAINT "platform_invoices_amounts_chk"
    CHECK ("list_price_paise" >= 0
       AND "discount_paise" BETWEEN 0 AND "list_price_paise"
       AND "total_paise" = "list_price_paise" - "discount_paise"
       AND "gst_rate_bps" BETWEEN 0 AND 2800
       AND "taxable_paise" >= 0 AND "gst_paise" >= 0
       AND "taxable_paise" + "gst_paise" = "total_paise"
       AND ("discount_paise" = 0 OR "discount_reason" IS NOT NULL));
ALTER TABLE "platform_invoices" ADD CONSTRAINT "platform_invoices_chk"
    CHECK ("period_end" >= "period_start"
       AND "period_end" <= "period_start" + 400
       AND "due_on" >= "issued_on"
       AND "invoice_number" >= 1
       AND "invoice_no" <> ''
       AND ("seller_gstin" IS NULL OR "seller_gstin" ~ '^[0-9]{2}[A-Z0-9]{13}$')
       AND ("buyer_gstin" IS NULL OR "buyer_gstin" ~ '^[0-9]{2}[A-Z0-9]{13}$')
       AND ("status" <> 'OPEN' OR ("paid_at" IS NULL AND "voided_at" IS NULL))
       AND ("status" <> 'PAID' OR ("paid_at" IS NOT NULL AND "voided_at" IS NULL))
       AND ("status" <> 'VOID' OR ("voided_at" IS NOT NULL AND "void_reason" IS NOT NULL))
       -- Payment details are all set or all unset.
       AND (("paid_at" IS NULL) = ("paid_on" IS NULL)
            AND ("paid_at" IS NULL) = ("payment_method" IS NULL)));
-- The worker issues at most one live renewal invoice per gym and start date, however often
-- it runs.
ALTER TABLE "platform_invoices" ADD CONSTRAINT "platform_invoices_one_auto_renewal_excl"
    EXCLUDE USING btree ("gym_id" WITH =, "period_start" WITH =)
    WHERE ("auto_renewal" AND "status" <> 'VOID');

-- ----- Tier change requests ------------------------------------------------------------------
ALTER TABLE "platform_plan_requests" ADD CONSTRAINT "platform_plan_requests_chk"
    CHECK (("status" = 'OPEN') = ("handled_at" IS NULL)
       AND ("status" <> 'FULFILLED' OR "invoice_id" IS NOT NULL)
       AND ("status" <> 'DECLINED' OR "decline_reason" IS NOT NULL));
ALTER TABLE "platform_plan_requests" ADD CONSTRAINT "platform_plan_requests_one_open_excl"
    EXCLUDE USING btree ("gym_id" WITH =) WHERE ("status" = 'OPEN');

-- ----- Seed tiers ----------------------------------------------------------------------------
-- Trials run on Pro (everything), so gyms can try the whole product.
-- Starting points with PLACEHOLDER PRICES: platform administrators edit them through the API
-- (PATCH /api/v1/admin/platform-plans/{planId}) before charging anyone.
INSERT INTO "platform_plans" ("id", "code", "name", "description", "sort_order", "is_trial_default",
    "max_branches", "max_active_members", "max_staff", "features",
    "monthly_price_paise", "yearly_price_paise", "gst_rate_bps", "updated_at")
VALUES
    (gen_random_uuid(), 'starter', 'Starter', 'One branch, the essentials.', 10, false,
     1, 150, 3, ARRAY[]::"platform_feature"[], 99900, 999000, 1800, now()),
    (gen_random_uuid(), 'growth', 'Growth', 'Up to three branches, reports, QR check-in and app push.',
     20, false, 3, 750, 15,
     ARRAY['REPORTS', 'SELF_CHECK_IN', 'PUSH_NOTIFICATIONS']::"platform_feature"[],
     249900, 2499000, 1800, now()),
    (gen_random_uuid(), 'pro', 'Pro', 'Unlimited branches, members and staff; every feature.', 30,
     true, NULL, NULL, NULL,
     ARRAY['REPORTS', 'REPORT_EXPORT', 'SELF_CHECK_IN', 'PUSH_NOTIFICATIONS']::"platform_feature"[],
     499900, 4999000, 1800, now());

-- ----- Backfill: every existing gym starts a 14-day trial on the trial tier, 7 grace days ----
-- (dates in India time, the platform's default PLATFORM_TIMEZONE). Before RLS is forced below.
INSERT INTO "platform_subscriptions" ("gym_id", "trial_plan_id", "trial_start_on", "trial_end_on",
    "grace_days", "updated_at")
SELECT g."id", p."id", (now() AT TIME ZONE 'Asia/Kolkata')::date,
       (now() AT TIME ZONE 'Asia/Kolkata')::date + 13, 7, now()
FROM "gyms" g CROSS JOIN "platform_plans" p
WHERE p."is_trial_default";

-- ----- Row-Level Security --------------------------------------------------------------------
-- The platform context: set only by withPlatformContext() (super-admin billing routes and the
-- worker's billing jobs), never together with a gym.
CREATE FUNCTION app_is_platform() RETURNS boolean
    LANGUAGE sql STABLE PARALLEL SAFE
    AS $$ SELECT coalesce(current_setting('app.platform', true), '') = 'on' $$;

-- Trials: a gym reads its own row and creates it with the gym; only the platform changes it.
ALTER TABLE "platform_subscriptions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "platform_subscriptions" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_read" ON "platform_subscriptions" FOR SELECT
    USING ("gym_id" = app_current_gym_id());
CREATE POLICY "tenant_create" ON "platform_subscriptions" FOR INSERT
    WITH CHECK ("gym_id" = app_current_gym_id());
CREATE POLICY "platform_all" ON "platform_subscriptions"
    USING (app_is_platform() AND app_current_gym_id() IS NULL)
    WITH CHECK (app_is_platform() AND app_current_gym_id() IS NULL);

-- Invoices: a gym can only read its own. Issuing, payment and voids are platform-only, so no
-- bug in gym-scoped code can mark an invoice paid.
ALTER TABLE "platform_invoices" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "platform_invoices" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_read" ON "platform_invoices" FOR SELECT
    USING ("gym_id" = app_current_gym_id());
CREATE POLICY "platform_all" ON "platform_invoices"
    USING (app_is_platform() AND app_current_gym_id() IS NULL)
    WITH CHECK (app_is_platform() AND app_current_gym_id() IS NULL);

-- Requests: the gym creates and cancels its own; the platform answers them.
ALTER TABLE "platform_plan_requests" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "platform_plan_requests" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "platform_plan_requests"
    USING ("gym_id" = app_current_gym_id())
    WITH CHECK ("gym_id" = app_current_gym_id());
CREATE POLICY "platform_all" ON "platform_plan_requests"
    USING (app_is_platform() AND app_current_gym_id() IS NULL)
    WITH CHECK (app_is_platform() AND app_current_gym_id() IS NULL);

-- Invoice numbers: platform only.
ALTER TABLE "platform_invoice_sequences" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "platform_invoice_sequences" FORCE ROW LEVEL SECURITY;
CREATE POLICY "platform_all" ON "platform_invoice_sequences"
    USING (app_is_platform() AND app_current_gym_id() IS NULL)
    WITH CHECK (app_is_platform() AND app_current_gym_id() IS NULL);

-- Billing records are never deleted (invoices are voided; trials live as long as the gym).
REVOKE DELETE ON "platform_invoices", "platform_subscriptions", "platform_invoice_sequences"
    FROM gymconnect_app;
