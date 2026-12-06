-- CreateEnum
CREATE TYPE "expense_kind" AS ENUM ('GENERAL', 'SALARY', 'PT_COMMISSION');

-- AlterTable
ALTER TABLE "gyms" ADD COLUMN     "petty_cash_limit_paise" INTEGER NOT NULL DEFAULT 200000;

-- AlterTable
ALTER TABLE "staff_profiles" ADD COLUMN     "monthly_salary_paise" INTEGER,
ADD COLUMN     "pt_session_rate_paise" INTEGER;

-- AlterTable
ALTER TABLE "pt_sessions" ADD COLUMN     "commission_paise" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "expense_categories" (
    "id" UUID NOT NULL,
    "gym_id" UUID NOT NULL,
    "name" VARCHAR(60) NOT NULL,
    "system_key" "expense_kind",
    "status" "plan_status" NOT NULL DEFAULT 'ACTIVE',
    "sort_order" SMALLINT NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "expense_categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "expenses" (
    "id" UUID NOT NULL,
    "gym_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "category_id" UUID NOT NULL,
    "kind" "expense_kind" NOT NULL DEFAULT 'GENERAL',
    "staff_id" UUID,
    "pay_period" DATE,
    "amount_paise" INTEGER NOT NULL,
    "gst_paise" INTEGER NOT NULL DEFAULT 0,
    "method" "payment_method" NOT NULL,
    "payee" VARCHAR(120),
    "description" VARCHAR(300) NOT NULL,
    "reference" VARCHAR(100),
    "paid_at" TIMESTAMPTZ(3) NOT NULL,
    "spent_on" DATE NOT NULL,
    "recorded_by_id" UUID,
    "voided_at" TIMESTAMPTZ(3),
    "voided_by_id" UUID,
    "void_reason" VARCHAR(300),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "expenses_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "expense_categories_gym_id_id_key" ON "expense_categories"("gym_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "expense_categories_gym_id_name_key" ON "expense_categories"("gym_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "expense_categories_gym_id_system_key_key" ON "expense_categories"("gym_id", "system_key");

-- CreateIndex
CREATE INDEX "expenses_gym_id_spent_on_idx" ON "expenses"("gym_id", "spent_on");

-- CreateIndex
CREATE INDEX "expenses_gym_id_branch_id_spent_on_idx" ON "expenses"("gym_id", "branch_id", "spent_on");

-- CreateIndex
CREATE INDEX "expenses_gym_id_category_id_spent_on_idx" ON "expenses"("gym_id", "category_id", "spent_on");

-- CreateIndex
CREATE INDEX "expenses_gym_id_staff_id_pay_period_idx" ON "expenses"("gym_id", "staff_id", "pay_period");

-- CreateIndex
CREATE UNIQUE INDEX "expenses_gym_id_id_key" ON "expenses"("gym_id", "id");

-- AddForeignKey
ALTER TABLE "expense_categories" ADD CONSTRAINT "expense_categories_gym_id_fkey" FOREIGN KEY ("gym_id") REFERENCES "gyms"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_gym_id_branch_id_fkey" FOREIGN KEY ("gym_id", "branch_id") REFERENCES "gym_branches"("gym_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_gym_id_category_id_fkey" FOREIGN KEY ("gym_id", "category_id") REFERENCES "expense_categories"("gym_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_gym_id_staff_id_fkey" FOREIGN KEY ("gym_id", "staff_id") REFERENCES "gym_staff"("gym_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_recorded_by_id_fkey" FOREIGN KEY ("recorded_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_voided_by_id_fkey" FOREIGN KEY ("voided_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- =============================================================================================
-- Hand-written below this line: default categories, CHECK constraints and Row-Level Security.
-- Grants come from the ALTER DEFAULT PRIVILEGES in the Phase 3 migration (same owner role).
-- expenses.staff_id is a MATCH SIMPLE composite foreign key: checked only when set.
-- Keep the default category list in step with DEFAULT_EXPENSE_CATEGORIES in
-- src/modules/expenses/expense-categories.defaults.ts (used for new gyms).
-- =============================================================================================

-- Existing gyms get the default categories. This runs before RLS is enabled on the new table.
INSERT INTO "expense_categories" ("id", "gym_id", "name", "system_key", "sort_order", "updated_at")
SELECT gen_random_uuid(), g."id", d."name", d."system_key"::"expense_kind", d."sort_order", now()
  FROM "gyms" g
 CROSS JOIN (VALUES
    ('Rent', NULL, 10), ('Electricity', NULL, 20), ('Equipment', NULL, 30),
    ('Maintenance', NULL, 40), ('Marketing', NULL, 50), ('Supplies', NULL, 60),
    ('Salaries', 'SALARY', 70), ('Trainer commission', 'PT_COMMISSION', 80), ('Other', NULL, 90)
 ) AS d("name", "system_key", "sort_order");

ALTER TABLE "gyms" ADD CONSTRAINT "gyms_petty_cash_limit_chk"
    CHECK ("petty_cash_limit_paise" BETWEEN 0 AND 10000000);
ALTER TABLE "staff_profiles" ADD CONSTRAINT "staff_profiles_pay_chk"
    CHECK (("monthly_salary_paise" IS NULL OR "monthly_salary_paise" BETWEEN 0 AND 100000000)
       AND ("pt_session_rate_paise" IS NULL OR "pt_session_rate_paise" BETWEEN 0 AND 10000000));
ALTER TABLE "pt_sessions" ADD CONSTRAINT "pt_sessions_commission_chk"
    CHECK ("commission_paise" BETWEEN 0 AND 10000000);

ALTER TABLE "expense_categories" ADD CONSTRAINT "expense_categories_name_chk"
    CHECK (char_length(btrim("name")) > 0 AND "sort_order" BETWEEN 0 AND 9999);
-- System categories are never archived; GENERAL is not a system key.
ALTER TABLE "expense_categories" ADD CONSTRAINT "expense_categories_system_chk"
    CHECK ("system_key" IS NULL OR ("system_key" <> 'GENERAL' AND "status" = 'ACTIVE'));

ALTER TABLE "expenses" ADD CONSTRAINT "expenses_amount_chk"
    CHECK ("amount_paise" BETWEEN 1 AND 100000000
       AND "gst_paise" BETWEEN 0 AND "amount_paise");
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_kind_shape_chk"
    CHECK (("kind" = 'GENERAL' AND "staff_id" IS NULL AND "pay_period" IS NULL)
        OR ("kind" <> 'GENERAL' AND "staff_id" IS NOT NULL AND "pay_period" IS NOT NULL
            AND extract(day FROM "pay_period") = 1));
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_description_chk"
    CHECK (char_length(btrim("description")) > 0);
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_void_consistent_chk"
    CHECK (("voided_at" IS NULL) = ("void_reason" IS NULL));

-- ----- Row-Level Security --------------------------------------------------------------------
ALTER TABLE "expense_categories" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "expense_categories" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "expense_categories"
    USING ("gym_id" = app_current_gym_id())
    WITH CHECK ("gym_id" = app_current_gym_id());

ALTER TABLE "expenses" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "expenses" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "expenses"
    USING ("gym_id" = app_current_gym_id())
    WITH CHECK ("gym_id" = app_current_gym_id());
