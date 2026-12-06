-- Phase 13: gym discovery and leads. Branch listings (opt-in public profiles) with opening hours
-- and the plans they show, and leads (enquiries and free-trial requests from signed-in users).
-- A new public, read-only database context sees published listings and exactly what they show.
--
-- Note: the new notification_type value is not used in this migration (a new enum value cannot
-- be used in the transaction that adds it).

-- CreateEnum
CREATE TYPE "amenity" AS ENUM ('AIR_CONDITIONING', 'PARKING', 'SHOWERS', 'LOCKERS', 'CHANGING_ROOMS', 'CARDIO', 'FREE_WEIGHTS', 'MACHINES', 'PERSONAL_TRAINING', 'GROUP_CLASSES', 'YOGA', 'ZUMBA', 'CROSSFIT', 'MARTIAL_ARTS', 'SWIMMING_POOL', 'SAUNA', 'STEAM_ROOM', 'CAFE', 'WIFI', 'DRINKING_WATER', 'WHEELCHAIR_ACCESS');

-- CreateEnum
CREATE TYPE "listing_audience" AS ENUM ('ALL', 'WOMEN_ONLY', 'MEN_ONLY');

-- CreateEnum
CREATE TYPE "lead_kind" AS ENUM ('ENQUIRY', 'TRIAL_VISIT');

-- CreateEnum
CREATE TYPE "lead_status" AS ENUM ('NEW', 'CONTACTED', 'CONVERTED', 'CLOSED');

-- AlterEnum
ALTER TYPE "notification_type" ADD VALUE 'LEAD_RECEIVED';

-- CreateTable
CREATE TABLE "branch_listings" (
    "id" UUID NOT NULL,
    "gym_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "slug" VARCHAR(80) NOT NULL,
    "is_published" BOOLEAN NOT NULL DEFAULT false,
    "published_at" TIMESTAMPTZ(3),
    "headline" VARCHAR(120),
    "description" VARCHAR(2000),
    "locality" VARCHAR(100),
    "amenities" "amenity"[] DEFAULT ARRAY[]::"amenity"[],
    "audience" "listing_audience" NOT NULL DEFAULT 'ALL',
    "contact_phone" VARCHAR(16),
    "contact_email" VARCHAR(254),
    "website_url" VARCHAR(500),
    "photo_urls" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "latitude" DOUBLE PRECISION,
    "longitude" DOUBLE PRECISION,
    "updated_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "branch_listings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "branch_listing_hours" (
    "id" UUID NOT NULL,
    "gym_id" UUID NOT NULL,
    "listing_id" UUID NOT NULL,
    "weekday" SMALLINT NOT NULL,
    "opens_minute" SMALLINT NOT NULL,
    "closes_minute" SMALLINT NOT NULL,

    CONSTRAINT "branch_listing_hours_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "branch_listing_plans" (
    "gym_id" UUID NOT NULL,
    "listing_id" UUID NOT NULL,
    "plan_id" UUID NOT NULL,

    CONSTRAINT "branch_listing_plans_pkey" PRIMARY KEY ("listing_id","plan_id")
);

-- CreateTable
CREATE TABLE "leads" (
    "id" UUID NOT NULL,
    "gym_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "listing_id" UUID,
    "user_id" UUID,
    "kind" "lead_kind" NOT NULL,
    "full_name" VARCHAR(100) NOT NULL,
    "phone" VARCHAR(16) NOT NULL,
    "email" VARCHAR(254),
    "message" VARCHAR(1000),
    "preferred_date" DATE,
    "status" "lead_status" NOT NULL DEFAULT 'NEW',
    "status_note" VARCHAR(500),
    "member_id" UUID,
    "handled_by_id" UUID,
    "contacted_at" TIMESTAMPTZ(3),
    "closed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "leads_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "branch_listings_slug_key" ON "branch_listings"("slug");

-- CreateIndex
CREATE INDEX "branch_listings_is_published_latitude_longitude_idx" ON "branch_listings"("is_published", "latitude", "longitude");

-- CreateIndex
CREATE UNIQUE INDEX "branch_listings_gym_id_id_key" ON "branch_listings"("gym_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "branch_listings_gym_id_branch_id_key" ON "branch_listings"("gym_id", "branch_id");

-- CreateIndex
CREATE INDEX "branch_listing_hours_gym_id_listing_id_weekday_idx" ON "branch_listing_hours"("gym_id", "listing_id", "weekday");

-- CreateIndex
CREATE INDEX "branch_listing_plans_gym_id_plan_id_idx" ON "branch_listing_plans"("gym_id", "plan_id");

-- CreateIndex
CREATE INDEX "leads_gym_id_status_created_at_idx" ON "leads"("gym_id", "status", "created_at");

-- CreateIndex
CREATE INDEX "leads_gym_id_branch_id_created_at_idx" ON "leads"("gym_id", "branch_id", "created_at");

-- CreateIndex
CREATE INDEX "leads_gym_id_member_id_idx" ON "leads"("gym_id", "member_id");

-- CreateIndex
CREATE INDEX "leads_user_id_created_at_idx" ON "leads"("user_id", "created_at");

-- AddForeignKey
ALTER TABLE "branch_listings" ADD CONSTRAINT "branch_listings_gym_id_fkey" FOREIGN KEY ("gym_id") REFERENCES "gyms"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "branch_listings" ADD CONSTRAINT "branch_listings_gym_id_branch_id_fkey" FOREIGN KEY ("gym_id", "branch_id") REFERENCES "gym_branches"("gym_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "branch_listings" ADD CONSTRAINT "branch_listings_updated_by_id_fkey" FOREIGN KEY ("updated_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "branch_listing_hours" ADD CONSTRAINT "branch_listing_hours_gym_id_listing_id_fkey" FOREIGN KEY ("gym_id", "listing_id") REFERENCES "branch_listings"("gym_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "branch_listing_plans" ADD CONSTRAINT "branch_listing_plans_gym_id_listing_id_fkey" FOREIGN KEY ("gym_id", "listing_id") REFERENCES "branch_listings"("gym_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "branch_listing_plans" ADD CONSTRAINT "branch_listing_plans_gym_id_plan_id_fkey" FOREIGN KEY ("gym_id", "plan_id") REFERENCES "membership_plans"("gym_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leads" ADD CONSTRAINT "leads_gym_id_fkey" FOREIGN KEY ("gym_id") REFERENCES "gyms"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leads" ADD CONSTRAINT "leads_gym_id_branch_id_fkey" FOREIGN KEY ("gym_id", "branch_id") REFERENCES "gym_branches"("gym_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leads" ADD CONSTRAINT "leads_gym_id_listing_id_fkey" FOREIGN KEY ("gym_id", "listing_id") REFERENCES "branch_listings"("gym_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leads" ADD CONSTRAINT "leads_gym_id_member_id_fkey" FOREIGN KEY ("gym_id", "member_id") REFERENCES "members"("gym_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leads" ADD CONSTRAINT "leads_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leads" ADD CONSTRAINT "leads_handled_by_id_fkey" FOREIGN KEY ("handled_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Hand-written below this line: CHECK constraints and Row-Level Security.

-- ----- Listings ------------------------------------------------------------------------------
ALTER TABLE "branch_listings" ADD CONSTRAINT "branch_listings_chk"
    CHECK ("slug" ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND char_length("slug") BETWEEN 3 AND 80
       AND "amenities" IS NOT NULL AND "photo_urls" IS NOT NULL
       AND cardinality("photo_urls") <= 10
       AND ("latitude" IS NULL) = ("longitude" IS NULL)
       AND ("latitude" IS NULL OR ("latitude" BETWEEN -90 AND 90 AND "longitude" BETWEEN -180 AND 180))
       AND ("contact_phone" IS NULL OR "contact_phone" ~ '^\+[1-9][0-9]{6,14}$')
       AND ("contact_email" IS NULL OR "contact_email" = lower("contact_email"))
       AND ("website_url" IS NULL OR "website_url" ~ '^https://')
       -- A published listing has a description and a publication time.
       AND (NOT "is_published" OR ("published_at" IS NOT NULL AND "description" IS NOT NULL)));

-- Opening hours: [opens, closes) within one day, never overlapping on the same weekday.
ALTER TABLE "branch_listing_hours" ADD CONSTRAINT "branch_listing_hours_chk"
    CHECK ("weekday" BETWEEN 1 AND 7 AND "opens_minute" >= 0
       AND "opens_minute" < "closes_minute" AND "closes_minute" <= 1440);
ALTER TABLE "branch_listing_hours" ADD CONSTRAINT "branch_listing_hours_no_overlap_excl"
    EXCLUDE USING gist ("listing_id" WITH =, "weekday" WITH =,
                        int4range("opens_minute", "closes_minute") WITH &&);

-- ----- Leads ---------------------------------------------------------------------------------
ALTER TABLE "leads" ADD CONSTRAINT "leads_chk"
    CHECK ("phone" ~ '^\+[1-9][0-9]{6,14}$'
       AND char_length(btrim("full_name")) >= 2
       AND ("email" IS NULL OR "email" = lower("email"))
       AND ("kind" <> 'TRIAL_VISIT' OR "preferred_date" IS NOT NULL)
       AND ("status" <> 'CONVERTED' OR "member_id" IS NOT NULL)
       AND ("status" NOT IN ('CONVERTED', 'CLOSED') OR "closed_at" IS NOT NULL));
-- One open enquiry per person per branch.
ALTER TABLE "leads" ADD CONSTRAINT "leads_one_open_per_user_excl"
    EXCLUDE USING btree ("user_id" WITH =, "branch_id" WITH =)
    WHERE ("user_id" IS NOT NULL AND "status" IN ('NEW', 'CONTACTED'));

-- ----- Row-Level Security --------------------------------------------------------------------
-- The public context (anonymous discovery): set only by withPublicContext(), never with a gym
-- or user. Every policy that honours it is SELECT-only and limited to published listings.
CREATE FUNCTION app_is_public() RETURNS boolean
    LANGUAGE sql STABLE PARALLEL SAFE
    AS $$ SELECT coalesce(current_setting('app.public', true), '') = 'on' $$;

ALTER TABLE "branch_listings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "branch_listings" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "branch_listings"
    USING ("gym_id" = app_current_gym_id())
    WITH CHECK ("gym_id" = app_current_gym_id());
CREATE POLICY "public_read" ON "branch_listings" FOR SELECT
    USING (app_is_public() AND app_current_gym_id() IS NULL AND "is_published");

ALTER TABLE "branch_listing_hours" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "branch_listing_hours" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "branch_listing_hours"
    USING ("gym_id" = app_current_gym_id())
    WITH CHECK ("gym_id" = app_current_gym_id());
CREATE POLICY "public_read" ON "branch_listing_hours" FOR SELECT
    USING (app_is_public() AND app_current_gym_id() IS NULL AND EXISTS (
        SELECT 1 FROM "branch_listings" bl
        WHERE bl."id" = "branch_listing_hours"."listing_id"
          AND bl."gym_id" = "branch_listing_hours"."gym_id" AND bl."is_published"));

ALTER TABLE "branch_listing_plans" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "branch_listing_plans" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "branch_listing_plans"
    USING ("gym_id" = app_current_gym_id())
    WITH CHECK ("gym_id" = app_current_gym_id());
CREATE POLICY "public_read" ON "branch_listing_plans" FOR SELECT
    USING (app_is_public() AND app_current_gym_id() IS NULL AND EXISTS (
        SELECT 1 FROM "branch_listings" bl
        WHERE bl."id" = "branch_listing_plans"."listing_id"
          AND bl."gym_id" = "branch_listing_plans"."gym_id" AND bl."is_published"));

-- Existing tenant tables: the public context reads active branches with a published listing,
-- and active plans shown on one. Nothing else of a gym is ever visible to it.
CREATE POLICY "public_read" ON "gym_branches" FOR SELECT
    USING (app_is_public() AND app_current_gym_id() IS NULL AND "is_active" AND EXISTS (
        SELECT 1 FROM "branch_listings" bl
        WHERE bl."branch_id" = "gym_branches"."id"
          AND bl."gym_id" = "gym_branches"."gym_id" AND bl."is_published"));
CREATE POLICY "public_read" ON "membership_plans" FOR SELECT
    USING (app_is_public() AND app_current_gym_id() IS NULL AND "status" = 'ACTIVE' AND EXISTS (
        SELECT 1 FROM "branch_listing_plans" lp
        JOIN "branch_listings" bl ON bl."id" = lp."listing_id" AND bl."gym_id" = lp."gym_id"
        WHERE lp."plan_id" = "membership_plans"."id"
          AND lp."gym_id" = "membership_plans"."gym_id" AND bl."is_published"));

-- Leads: the gym's rows; in the user's own context (no gym), the user's own enquiries, read-only.
ALTER TABLE "leads" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "leads" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "leads"
    USING ("gym_id" = app_current_gym_id())
    WITH CHECK ("gym_id" = app_current_gym_id());
CREATE POLICY "user_self_read" ON "leads" FOR SELECT
    USING (app_current_gym_id() IS NULL AND "user_id" = app_current_user_id());

-- Leads are closed, never deleted.
REVOKE DELETE ON "leads" FROM gymconnect_app;
