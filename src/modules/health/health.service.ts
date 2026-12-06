import { readdirSync } from 'node:fs';
import { appInfo } from '../../config/app-info.js';
import { appliedMigrationNames, checkDatabaseConnection } from '../../config/database.js';
import { logger } from '../../config/logger.js';
import { pingRedis, sharedRedis } from '../../config/redis.js';
import type { HealthData, ReadinessData } from './health.types.js';

export async function getHealth(): Promise<HealthData> {
  const databaseUp = await checkDatabaseConnection();

  return {
    status: databaseUp ? 'ok' : 'degraded',
    database: databaseUp ? 'up' : 'down',
    version: appInfo.version,
    timestamp: new Date().toISOString(),
  };
}

// ----- Probes (Docker healthcheck, load balancers) -------------------------------------------

let shuttingDown = false;

/** From now on readiness fails, so no new traffic is sent while the server drains. */
export function markShuttingDown(): void {
  shuttingDown = true;
}

/** Test hook. */
export function resetShutdownState(): void {
  shuttingDown = false;
}

/**
 * The migrations this build ships with (folder names under prisma/migrations), or null when the
 * folder is not there (the check is then skipped). Same relative path from src/ and dist/.
 */
export function expectedMigrations(
  directory: URL = new URL('../../../prisma/migrations/', import.meta.url),
): string[] | null {
  try {
    return readdirSync(directory, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
  } catch {
    return null;
  }
}

/** Once every migration is applied it stays applied: checked until it first succeeds. */
let migrationsConfirmed = false;

async function migrationsState(): Promise<ReadinessData['checks']['migrations']> {
  if (migrationsConfirmed) return 'applied';
  const expected = expectedMigrations();
  if (!expected) return 'unknown';
  try {
    const applied = new Set(await appliedMigrationNames());
    const missing = expected.filter((name) => !applied.has(name));
    if (missing.length > 0) {
      logger.warn({ missing }, 'Readiness: database migrations are not applied');
      return 'pending';
    }
    migrationsConfirmed = true;
    return 'applied';
  } catch (err) {
    logger.warn({ err }, 'Readiness: could not read the migration history');
    return 'pending';
  }
}

/** Liveness: the process answers. No dependency is checked (a restart would not fix them). */
export function getLiveness(): { status: 'ok' } {
  return { status: 'ok' };
}

/**
 * Readiness: the API can serve requests: PostgreSQL answers, every migration this build expects
 * is applied (a new image on an old schema is not ready), Redis answers when configured, and the
 * server is not shutting down.
 */
export async function getReadiness(): Promise<ReadinessData> {
  const database = (await checkDatabaseConnection()) ? 'up' : 'down';
  // Without the database the history cannot be read: unknown, and the database check fails.
  const migrations = database === 'up' ? await migrationsState() : 'unknown';
  const client = sharedRedis();
  const redis = client ? ((await pingRedis(client)) ? 'up' : 'down') : 'not_configured';
  const ready = !shuttingDown && database === 'up' && migrations !== 'pending' && redis !== 'down';
  return {
    status: ready ? 'ready' : 'not_ready',
    checks: { database, migrations, redis, shuttingDown },
  };
}
