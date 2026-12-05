-- CreateEnum
CREATE TYPE "trainer_specialization" AS ENUM ('STRENGTH_TRAINING', 'WEIGHT_LOSS', 'BODYBUILDING', 'CROSSFIT', 'FUNCTIONAL_TRAINING', 'YOGA', 'PILATES', 'ZUMBA', 'AEROBICS', 'CARDIO', 'MARTIAL_ARTS', 'BOXING', 'NUTRITION', 'PHYSIOTHERAPY', 'SENIOR_FITNESS', 'PRENATAL_FITNESS', 'SPORTS_CONDITIONING');

-- CreateTable
CREATE TABLE "staff_profiles" (
    "staff_id" UUID NOT NULL,
    "gym_id" UUID NOT NULL,
    "job_title" VARCHAR(100),
    "employee_code" VARCHAR(30),
    "joined_on" DATE,
    "left_on" DATE,
    "emergency_contact_name" VARCHAR(100),
    "emergency_contact_phone" VARCHAR(16),
    "notes" VARCHAR(2000),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "staff_profiles_pkey" PRIMARY KEY ("staff_id")
);

-- CreateTable
CREATE TABLE "trainer_profiles" (
    "staff_id" UUID NOT NULL,
    "gym_id" UUID NOT NULL,
    "bio" VARCHAR(2000),
    "experience_years" SMALLINT,
    "specializations" "trainer_specialization"[] DEFAULT ARRAY[]::"trainer_specialization"[],
    "certifications" JSONB NOT NULL DEFAULT '[]',
    "languages" VARCHAR(2)[] DEFAULT ARRAY[]::VARCHAR(2)[],
    "is_public" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "trainer_profiles_pkey" PRIMARY KEY ("staff_id")
);

-- CreateTable
CREATE TABLE "trainer_branches" (
    "gym_id" UUID NOT NULL,
    "staff_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "trainer_branches_pkey" PRIMARY KEY ("staff_id","branch_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "staff_profiles_gym_id_staff_id_key" ON "staff_profiles"("gym_id", "staff_id");

-- CreateIndex
CREATE UNIQUE INDEX "staff_profiles_gym_id_employee_code_key" ON "staff_profiles"("gym_id", "employee_code");

-- CreateIndex
CREATE INDEX "trainer_profiles_gym_id_is_public_idx" ON "trainer_profiles"("gym_id", "is_public");

-- CreateIndex
CREATE UNIQUE INDEX "trainer_profiles_gym_id_staff_id_key" ON "trainer_profiles"("gym_id", "staff_id");

-- CreateIndex
CREATE INDEX "trainer_branches_gym_id_branch_id_idx" ON "trainer_branches"("gym_id", "branch_id");

-- AddForeignKey
ALTER TABLE "staff_profiles" ADD CONSTRAINT "staff_profiles_gym_id_staff_id_fkey" FOREIGN KEY ("gym_id", "staff_id") REFERENCES "gym_staff"("gym_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trainer_profiles" ADD CONSTRAINT "trainer_profiles_gym_id_staff_id_fkey" FOREIGN KEY ("gym_id", "staff_id") REFERENCES "gym_staff"("gym_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trainer_branches" ADD CONSTRAINT "trainer_branches_gym_id_staff_id_fkey" FOREIGN KEY ("gym_id", "staff_id") REFERENCES "trainer_profiles"("gym_id", "staff_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trainer_branches" ADD CONSTRAINT "trainer_branches_gym_id_branch_id_fkey" FOREIGN KEY ("gym_id", "branch_id") REFERENCES "gym_branches"("gym_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;


-- =============================================================================================
-- Hand-written below this line: CHECK constraints and Row-Level Security.
-- Grants come from the ALTER DEFAULT PRIVILEGES in the Phase 3 migration (same owner role).
-- =============================================================================================

ALTER TABLE "staff_profiles" ADD CONSTRAINT "staff_profiles_dates_ordered_chk"
    CHECK ("left_on" IS NULL OR "joined_on" IS NULL OR "left_on" >= "joined_on");
ALTER TABLE "staff_profiles" ADD CONSTRAINT "staff_profiles_employee_code_format_chk"
    CHECK ("employee_code" IS NULL OR "employee_code" ~ '^[A-Za-z0-9/_-]{1,30}$');
ALTER TABLE "staff_profiles" ADD CONSTRAINT "staff_profiles_emergency_phone_e164_chk"
    CHECK ("emergency_contact_phone" IS NULL OR "emergency_contact_phone" ~ '^\+[1-9][0-9]{7,14}$');

ALTER TABLE "trainer_profiles" ADD CONSTRAINT "trainer_profiles_experience_range_chk"
    CHECK ("experience_years" IS NULL OR "experience_years" BETWEEN 0 AND 70);
-- Prisma always creates list columns as nullable; these CHECKs make them effectively NOT NULL.
ALTER TABLE "trainer_profiles" ADD CONSTRAINT "trainer_profiles_specializations_chk"
    CHECK ("specializations" IS NOT NULL AND cardinality("specializations") <= 17);
ALTER TABLE "trainer_profiles" ADD CONSTRAINT "trainer_profiles_languages_chk"
    CHECK ("languages" IS NOT NULL AND cardinality("languages") <= 10);
ALTER TABLE "trainer_profiles" ADD CONSTRAINT "trainer_profiles_certifications_array_chk"
    CHECK (jsonb_typeof("certifications") = 'array' AND jsonb_array_length("certifications") <= 20);

-- ----- Row-Level Security (same pattern as Phase 3) -------------------------------------------

ALTER TABLE "staff_profiles" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "staff_profiles" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "staff_profiles"
    USING ("gym_id" = app_current_gym_id())
    WITH CHECK ("gym_id" = app_current_gym_id());

ALTER TABLE "trainer_profiles" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "trainer_profiles" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "trainer_profiles"
    USING ("gym_id" = app_current_gym_id())
    WITH CHECK ("gym_id" = app_current_gym_id());

ALTER TABLE "trainer_branches" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "trainer_branches" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "trainer_branches"
    USING ("gym_id" = app_current_gym_id())
    WITH CHECK ("gym_id" = app_current_gym_id());
