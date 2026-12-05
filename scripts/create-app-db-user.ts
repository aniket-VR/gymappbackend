/**
 * Creates (or updates the password of) the database login role the API uses, taken from
 * DATABASE_URL, and makes it a member of gymconnect_app. Run after `npm run db:deploy`:
 *
 *   npm run db:create-app-user
 *
 * Needs MIGRATION_DATABASE_URL (the owner role that runs migrations) and DATABASE_URL (the API).
 */
import 'dotenv/config';
import { ensureAppDbUser } from './lib/app-db-user.js';

const ownerUrl = process.env['MIGRATION_DATABASE_URL'];
const appUrl = process.env['DATABASE_URL'];

if (!ownerUrl || !appUrl) {
  process.stderr.write(
    'Error: set both MIGRATION_DATABASE_URL and DATABASE_URL (see .env.example)\n',
  );
  process.exit(1);
}

try {
  const result = await ensureAppDbUser(ownerUrl, appUrl);
  process.stdout.write(`Application database role ${result}.\n`);
} catch (error) {
  process.stderr.write(`Error: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
}
