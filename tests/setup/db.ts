import { checkDatabaseConnection, prisma } from '../../src/config/database.js';

/** True when TEST_DATABASE_URL points at a reachable PostgreSQL. Use with describe.skipIf. */
export const databaseReachable = await checkDatabaseConnection();

if (process.env['REQUIRE_DB_TESTS'] === 'true' && !databaseReachable) {
  throw new Error('REQUIRE_DB_TESTS=true but the test database is not reachable');
}

/** Deletes all rows. Refuses to run against any database whose name does not end in "_test". */
export async function resetDatabase(): Promise<void> {
  const rows = await prisma.$queryRaw<{ name: string }[]>`SELECT current_database() AS name`;
  const name = rows[0]?.name ?? '';
  if (!name.endsWith('_test')) {
    throw new Error(`Refusing to reset database "${name}": its name does not end in "_test"`);
  }
  await prisma.$executeRaw`TRUNCATE TABLE users, refresh_tokens, user_tokens CASCADE`;
}
