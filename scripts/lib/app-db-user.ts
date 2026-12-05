import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../src/generated/prisma/client.js';

/** The NOLOGIN group role created by the Phase 3 migration. It may only read and write rows. */
export const APP_GROUP_ROLE = 'gymconnect_app';

/**
 * Makes the login role named in `appUrl` exist, with the password from `appUrl`, as a member of
 * gymconnect_app. Connects with `ownerUrl` (the migration/owner role). Idempotent.
 *
 * Credentials come only from the two URLs; identifiers and the password are quoted by
 * PostgreSQL's format(%I, %L), never concatenated by hand.
 */
export async function ensureAppDbUser(
  ownerUrl: string,
  appUrl: string,
): Promise<'created' | 'updated'> {
  const user = decodeURIComponent(new URL(appUrl).username);
  const password = decodeURIComponent(new URL(appUrl).password);
  const owner = decodeURIComponent(new URL(ownerUrl).username);

  if (!user || !password) throw new Error('DATABASE_URL must contain a user name and a password');
  if (user === owner) {
    throw new Error(
      'DATABASE_URL and MIGRATION_DATABASE_URL use the same role. The API must use its own role, ' +
        'otherwise Row-Level Security is bypassed.',
    );
  }

  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: ownerUrl }) });
  try {
    const groupExists = await db.$queryRaw<{ found: boolean }[]>`
      SELECT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = ${APP_GROUP_ROLE}) AS found`;
    if (!groupExists[0]?.found) {
      throw new Error(`Role ${APP_GROUP_ROLE} does not exist yet: run "npm run db:deploy" first`);
    }

    const existing = await db.$queryRaw<{ found: boolean }[]>`
      SELECT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = ${user}) AS found`;
    const verb = existing[0]?.found ? 'ALTER' : 'CREATE';

    for (const template of [`${verb} ROLE %I LOGIN PASSWORD %L`, `GRANT ${APP_GROUP_ROLE} TO %I`]) {
      const rows = await db.$queryRaw<{ sql: string }[]>`
        SELECT format(${template}::text, ${user}::text, ${password}::text) AS sql`;
      await db.$executeRawUnsafe(rows[0]?.sql ?? '');
    }

    // A pre-existing role might have been created with dangerous attributes. Refuse it.
    const attributes = await db.$queryRaw<{ rolsuper: boolean; rolbypassrls: boolean }[]>`
      SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = ${user}`;
    if (attributes[0]?.rolsuper || attributes[0]?.rolbypassrls) {
      throw new Error(
        `Role "${user}" is SUPERUSER or BYPASSRLS, so Row-Level Security would not apply to it. ` +
          'Use a different user name in DATABASE_URL.',
      );
    }
    return verb === 'CREATE' ? 'created' : 'updated';
  } finally {
    await db.$disconnect();
  }
}
