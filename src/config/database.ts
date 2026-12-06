import { PrismaPg } from '@prisma/adapter-pg';
import { type Prisma, PrismaClient } from '../generated/prisma/client.js';
import { env } from './env.js';
import { logger } from './logger.js';

const adapter = new PrismaPg({
  connectionString: env.DATABASE_URL,
  // Fail fast instead of hanging when the database is unreachable.
  connectionTimeoutMillis: 5_000,
});

/** The single PrismaClient for the process. Connections are opened lazily on first query. */
export const prisma = new PrismaClient({ adapter });

/**
 * Either the root client or the client inside `prisma.$transaction(async (tx) => ...)`.
 * Repository functions accept it so services decide where transaction boundaries go.
 */
export type Db = PrismaClient | Prisma.TransactionClient;

const HEALTH_CHECK_TIMEOUT_MS = 2_000;

/** Returns true when the database answers a trivial query within the timeout. Never throws. */
export async function checkDatabaseConnection(): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        reject(new Error(`database health check timed out after ${HEALTH_CHECK_TIMEOUT_MS}ms`));
      }, HEALTH_CHECK_TIMEOUT_MS);
    });
    await Promise.race([prisma.$queryRaw`SELECT 1`, timeout]);
    return true;
  } catch (error) {
    logger.warn({ err: error }, 'Database health check failed');
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export async function disconnectDatabase(): Promise<void> {
  await prisma.$disconnect();
}

/**
 * Names of the migrations recorded as applied (finished, not rolled back). The API role may read
 * `_prisma_migrations` but not change it.
 */
export async function appliedMigrationNames(): Promise<string[]> {
  const rows = await prisma.$queryRaw<{ name: string }[]>`
    SELECT migration_name AS name FROM _prisma_migrations
    WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL`;
  return rows.map((row) => row.name);
}
