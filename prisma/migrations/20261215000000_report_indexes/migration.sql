-- Phase 11: reports. Live SQL aggregates over existing tables; no new tables, so no new RLS.
-- Indexes for the date-range queries that no earlier index covered.

-- CreateIndex
CREATE INDEX "members_gym_id_joined_on_idx" ON "members"("gym_id", "joined_on");

-- CreateIndex
CREATE INDEX "member_subscriptions_gym_id_created_at_idx" ON "member_subscriptions"("gym_id", "created_at");

-- CreateIndex
CREATE INDEX "pt_sessions_gym_id_session_date_idx" ON "pt_sessions"("gym_id", "session_date");

