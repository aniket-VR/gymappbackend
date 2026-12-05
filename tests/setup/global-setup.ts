import { execFileSync } from 'node:child_process';
import { ensureAppDbUser } from '../../scripts/lib/app-db-user.js';

function assertTestDatabase(variable: string, url: string): void {
  const databaseName = new URL(url).pathname.replace(/^\//, '');
  if (!databaseName.endsWith('_test')) {
    throw new Error(
      `${variable} points at "${databaseName}". Its name must end in "_test", because the ` +
        'test suite deletes all data in it.',
    );
  }
}

/**
 * Runs once before the test suite:
 *   1. applies migrations as the owner role (TEST_MIGRATION_DATABASE_URL), and
 *   2. creates the restricted app role from TEST_DATABASE_URL, which the tests connect as,
 *      so Row-Level Security is really enforced during tests.
 * Does nothing when TEST_DATABASE_URL is not set.
 */
export default async function setup(): Promise<void> {
  const appUrl = process.env['TEST_DATABASE_URL'];
  if (!appUrl) return;
  const ownerUrl = process.env['TEST_MIGRATION_DATABASE_URL'] ?? appUrl;
  assertTestDatabase('TEST_DATABASE_URL', appUrl);
  assertTestDatabase('TEST_MIGRATION_DATABASE_URL', ownerUrl);

  try {
    execFileSync('npx', ['prisma', 'migrate', 'deploy'], {
      // Both set explicitly: prisma.config.ts prefers MIGRATION_DATABASE_URL, and .env may hold
      // the development one.
      env: { ...process.env, DATABASE_URL: ownerUrl, MIGRATION_DATABASE_URL: ownerUrl },
      stdio: 'pipe',
    });
    if (ownerUrl !== appUrl) await ensureAppDbUser(ownerUrl, appUrl);
  } catch (error) {
    if (process.env['REQUIRE_DB_TESTS'] === 'true') throw error;
    // Unreachable database: the database tests will skip themselves.
  }
}
