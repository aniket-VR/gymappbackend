import { execFileSync } from 'node:child_process';

/**
 * Runs once before the test suite: applies Prisma migrations to the test database so the schema
 * always matches the code. Does nothing when TEST_DATABASE_URL is not set.
 */
export default function setup(): void {
  const url = process.env['TEST_DATABASE_URL'];
  if (!url) return;

  const databaseName = new URL(url).pathname.replace(/^\//, '');
  if (!databaseName.endsWith('_test')) {
    throw new Error(
      `TEST_DATABASE_URL points at "${databaseName}". Its name must end in "_test", because the ` +
        'test suite deletes all data in it.',
    );
  }

  try {
    execFileSync('npx', ['prisma', 'migrate', 'deploy'], {
      env: { ...process.env, DATABASE_URL: url },
      stdio: 'pipe',
    });
  } catch (error) {
    if (process.env['REQUIRE_DB_TESTS'] === 'true') throw error;
    // Unreachable database: the database tests will skip themselves.
  }
}
