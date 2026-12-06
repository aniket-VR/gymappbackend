import { PrismaPg } from '@prisma/adapter-pg';
import { afterAll } from 'vitest';
import { checkDatabaseConnection, prisma } from '../../src/config/database.js';
import { PrismaClient } from '../../src/generated/prisma/client.js';

/** True when TEST_DATABASE_URL points at a reachable PostgreSQL. Use with describe.skipIf. */
export const databaseReachable = await checkDatabaseConnection();

if (process.env['REQUIRE_DB_TESTS'] === 'true' && !databaseReachable) {
  throw new Error('REQUIRE_DB_TESTS=true but the test database is not reachable');
}

/**
 * Owner-role client for test housekeeping (TRUNCATE, which the app role may not do). Falls back
 * to the app client when only one test URL is configured.
 */
const ownerUrl = process.env['TEST_MIGRATION_DATABASE_URL'];
export const ownerPrisma = ownerUrl
  ? new PrismaClient({ adapter: new PrismaPg({ connectionString: ownerUrl }) })
  : prisma;

afterAll(async () => {
  if (ownerPrisma !== prisma) await ownerPrisma.$disconnect();
});

/**
 * Deletes all rows (but keeps the platform tiers the migration seeds: tests that change tiers
 * restore them). Refuses to run against any database whose name does not end in "_test". */
export async function resetDatabase(): Promise<void> {
  const rows = await ownerPrisma.$queryRaw<{ name: string }[]>`SELECT current_database() AS name`;
  const name = rows[0]?.name ?? '';
  if (!name.endsWith('_test')) {
    throw new Error(`Refusing to reset database "${name}": its name does not end in "_test"`);
  }
  await ownerPrisma.$executeRaw`
    TRUNCATE TABLE users, refresh_tokens, user_tokens,
                   gyms, gym_branches, gym_staff, gym_staff_branches,
                   staff_profiles, trainer_profiles, trainer_branches,
                   membership_plans, membership_plan_branches,
                   members, member_subscriptions, subscription_freezes,
                   pt_packages, pt_credits, pt_sessions, check_ins, payments, receipt_sequences,
                   expense_categories, expenses, gym_notification_settings, notifications,
                   notification_deliveries, push_devices,
                   platform_subscriptions, platform_invoices, platform_plan_requests,
                   platform_invoice_sequences,
                   branch_listings, branch_listing_hours, branch_listing_plans, leads CASCADE`;
}
