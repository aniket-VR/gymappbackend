-- CreateEnum
CREATE TYPE "notification_type" AS ENUM ('PAYMENT_RECEIPT', 'REFUND_RECEIPT', 'PT_SESSION_LOGGED', 'PT_SESSION_VOIDED', 'CHECK_IN', 'MEMBERSHIP_EXPIRING', 'MEMBERSHIP_EXPIRED', 'PAYMENT_DUE', 'STAFF_DIGEST');

-- CreateEnum
CREATE TYPE "notification_channel" AS ENUM ('EMAIL', 'PUSH');

-- CreateEnum
CREATE TYPE "delivery_status" AS ENUM ('PENDING', 'SENT', 'FAILED', 'SKIPPED');

-- CreateEnum
CREATE TYPE "push_platform" AS ENUM ('ANDROID', 'IOS', 'WEB');

-- CreateEnum
CREATE TYPE "staff_digest_frequency" AS ENUM ('OFF', 'DAILY', 'WEEKLY');

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "notify_email" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "notify_push" BOOLEAN NOT NULL DEFAULT true;

-- CreateTable
CREATE TABLE "gym_notification_settings" (
    "gym_id" UUID NOT NULL,
    "expiry_reminders" BOOLEAN NOT NULL DEFAULT true,
    "expiry_reminder_days" INTEGER[] DEFAULT ARRAY[7, 1]::INTEGER[],
    "expired_notice" BOOLEAN NOT NULL DEFAULT true,
    "dues_reminders" BOOLEAN NOT NULL DEFAULT true,
    "dues_reminder_interval_days" SMALLINT NOT NULL DEFAULT 7,
    "pt_activity" BOOLEAN NOT NULL DEFAULT true,
    "check_in_notice" BOOLEAN NOT NULL DEFAULT false,
    "staff_digest" "staff_digest_frequency" NOT NULL DEFAULT 'WEEKLY',
    "reminder_hour" SMALLINT NOT NULL DEFAULT 9,
    "updated_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "gym_notification_settings_pkey" PRIMARY KEY ("gym_id")
);

-- CreateTable
CREATE TABLE "notifications" (
    "id" UUID NOT NULL,
    "gym_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "member_id" UUID,
    "type" "notification_type" NOT NULL,
    "title" VARCHAR(150) NOT NULL,
    "body" VARCHAR(1000) NOT NULL,
    "data" JSONB NOT NULL DEFAULT '{}',
    "dedupe_key" VARCHAR(200),
    "read_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification_deliveries" (
    "id" UUID NOT NULL,
    "gym_id" UUID NOT NULL,
    "notification_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "channel" "notification_channel" NOT NULL,
    "status" "delivery_status" NOT NULL DEFAULT 'PENDING',
    "attempts" SMALLINT NOT NULL DEFAULT 0,
    "locked_until" TIMESTAMPTZ(3),
    "next_attempt_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_error" VARCHAR(300),
    "sent_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "notification_deliveries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "push_devices" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "token" VARCHAR(512) NOT NULL,
    "platform" "push_platform" NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_seen_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "push_devices_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "notifications_user_id_created_at_idx" ON "notifications"("user_id", "created_at");

-- CreateIndex
CREATE INDEX "notifications_gym_id_member_id_created_at_idx" ON "notifications"("gym_id", "member_id", "created_at");

-- CreateIndex
CREATE INDEX "notifications_gym_id_created_at_idx" ON "notifications"("gym_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "notifications_gym_id_id_key" ON "notifications"("gym_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "notifications_gym_id_user_id_dedupe_key_key" ON "notifications"("gym_id", "user_id", "dedupe_key");

-- CreateIndex
CREATE INDEX "notification_deliveries_status_next_attempt_at_idx" ON "notification_deliveries"("status", "next_attempt_at");

-- CreateIndex
CREATE UNIQUE INDEX "notification_deliveries_notification_id_channel_key" ON "notification_deliveries"("notification_id", "channel");

-- CreateIndex
CREATE UNIQUE INDEX "push_devices_token_key" ON "push_devices"("token");

-- CreateIndex
CREATE INDEX "push_devices_user_id_idx" ON "push_devices"("user_id");

-- AddForeignKey
ALTER TABLE "gym_notification_settings" ADD CONSTRAINT "gym_notification_settings_gym_id_fkey" FOREIGN KEY ("gym_id") REFERENCES "gyms"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gym_notification_settings" ADD CONSTRAINT "gym_notification_settings_updated_by_id_fkey" FOREIGN KEY ("updated_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_gym_id_fkey" FOREIGN KEY ("gym_id") REFERENCES "gyms"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_gym_id_member_id_fkey" FOREIGN KEY ("gym_id", "member_id") REFERENCES "members"("gym_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_deliveries" ADD CONSTRAINT "notification_deliveries_gym_id_notification_id_fkey" FOREIGN KEY ("gym_id", "notification_id") REFERENCES "notifications"("gym_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "push_devices" ADD CONSTRAINT "push_devices_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Hand-written below this line: CHECK constraints, Row-Level Security and column privileges.
-- Grants come from the ALTER DEFAULT PRIVILEGES in the Phase 3 migration (same owner role);
-- notifications narrows UPDATE to read_at below.
-- push_devices is per user (not per gym), like refresh_tokens: no RLS; queries filter by user_id.
-- =============================================================================================

ALTER TABLE "gym_notification_settings" ADD CONSTRAINT "gym_notification_settings_chk"
    CHECK ("expiry_reminder_days" IS NOT NULL
       AND cardinality("expiry_reminder_days") BETWEEN 1 AND 5
       AND 1 <= ALL ("expiry_reminder_days") AND 60 >= ALL ("expiry_reminder_days")
       AND "dues_reminder_interval_days" BETWEEN 1 AND 60
       AND "reminder_hour" BETWEEN 0 AND 23);

ALTER TABLE "notifications" ADD CONSTRAINT "notifications_content_chk"
    CHECK (char_length(btrim("title")) > 0 AND char_length(btrim("body")) > 0
       AND jsonb_typeof("data") = 'object');
-- Scheduled notifications always carry a dedupe key, so reruns cannot send them twice.
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_dedupe_chk"
    CHECK ("type" NOT IN ('MEMBERSHIP_EXPIRING', 'MEMBERSHIP_EXPIRED', 'PAYMENT_DUE', 'STAFF_DIGEST')
        OR "dedupe_key" IS NOT NULL);

ALTER TABLE "notification_deliveries" ADD CONSTRAINT "notification_deliveries_chk"
    CHECK ("attempts" BETWEEN 0 AND 20 AND (("status" = 'SENT') = ("sent_at" IS NOT NULL)));

ALTER TABLE "push_devices" ADD CONSTRAINT "push_devices_token_chk"
    CHECK (char_length("token") BETWEEN 20 AND 512);

-- The background worker's cross-gym sweep: set only by withWorkerContext() in the worker.
CREATE FUNCTION app_is_worker() RETURNS boolean
    LANGUAGE sql STABLE PARALLEL SAFE
    AS $$ SELECT coalesce(current_setting('app.worker', true), '') = 'on' $$;

-- ----- Row-Level Security --------------------------------------------------------------------
ALTER TABLE "gym_notification_settings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "gym_notification_settings" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "gym_notification_settings"
    USING ("gym_id" = app_current_gym_id())
    WITH CHECK ("gym_id" = app_current_gym_id());

-- Notifications: the gym's rows in a gym context; in the user's own context (inbox), their own
-- rows from every gym, which they may read and mark read (only read_at, see the grants below).
ALTER TABLE "notifications" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "notifications" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "notifications"
    USING ("gym_id" = app_current_gym_id())
    WITH CHECK ("gym_id" = app_current_gym_id());
CREATE POLICY "user_self_read" ON "notifications" FOR SELECT
    USING (app_current_gym_id() IS NULL AND "user_id" = app_current_user_id());
CREATE POLICY "user_self_mark_read" ON "notifications" FOR UPDATE
    USING (app_current_gym_id() IS NULL AND "user_id" = app_current_user_id())
    WITH CHECK (app_current_gym_id() IS NULL AND "user_id" = app_current_user_id());

REVOKE UPDATE ON "notifications" FROM gymconnect_app;
GRANT UPDATE ("read_at") ON "notifications" TO gymconnect_app;

-- Deliveries: the gym's rows; the worker may also list due ones across gyms (read only).
ALTER TABLE "notification_deliveries" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "notification_deliveries" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "notification_deliveries"
    USING ("gym_id" = app_current_gym_id())
    WITH CHECK ("gym_id" = app_current_gym_id());
CREATE POLICY "worker_sweep" ON "notification_deliveries" FOR SELECT
    USING (app_is_worker() AND app_current_gym_id() IS NULL);
