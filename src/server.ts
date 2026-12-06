import { checkDatabaseConnection, disconnectDatabase } from './config/database.js';
import { env } from './config/env.js';
import { logger } from './config/logger.js';
import { closeSharedRedis } from './config/redis.js';
import { captureError, flushSentry, initSentry } from './config/sentry.js';
import { isRowLevelSecurityEnforced } from './config/tenancy.js';
import { markShuttingDown } from './modules/health/health.service.js';
import { closeQueue } from './modules/notifications/notifications.queue.js';
import { createApp } from './app.js';

const SHUTDOWN_TIMEOUT_MS = 10_000;

initSentry('api');

const app = createApp();

const server = app.listen(env.PORT, () => {
  logger.info(`GymConnect API listening on port ${env.PORT} (${env.NODE_ENV})`);
  if (env.apiDocsEnabled) {
    logger.info(`API docs available at http://localhost:${env.PORT}/api-docs`);
  }

  // Report database status at boot, but keep serving: /api/v1/health reports "degraded".
  void checkDatabaseConnection().then(async (up) => {
    if (!up) {
      logger.warn('Database is not reachable - check DATABASE_URL and that PostgreSQL is running');
      return;
    }
    logger.info('Database connection OK');

    // A superuser / BYPASSRLS role would silently disable tenant isolation in the database.
    if (!(await isRowLevelSecurityEnforced())) {
      const message =
        'DATABASE_URL connects as a role that BYPASSES Row-Level Security. Use a dedicated role ' +
        '(npm run db:create-app-user). See README > Database roles.';
      if (env.isProduction) {
        logger.fatal(message);
        shutdown('row-level security not enforced', 1);
      } else {
        logger.error(message);
      }
    }
  });
});

// Timeouts. Caddy keeps idle upstream connections for 30 s (deploy/Caddyfile), so Node keeps them
// longer: otherwise Node could close one just as Caddy sends a request on it (a 502).
server.keepAliveTimeout = 65_000;
server.headersTimeout = 66_000;
// A whole request (headers and body) must arrive within 30 s (slow-client attacks).
server.requestTimeout = 30_000;

let shuttingDown = false;

function shutdown(reason: string, exitCode = 0): void {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ reason }, 'Shutting down');

  // Force exit if connections refuse to drain.
  setTimeout(() => {
    logger.error('Forced shutdown after timeout');
    process.exit(1);
  }, SHUTDOWN_TIMEOUT_MS).unref();

  // Readiness answers 503 from now on; requests in flight finish, idle keep-alive connections
  // are closed so the server can stop.
  markShuttingDown();
  server.close((closeError) => {
    if (closeError) logger.error({ err: closeError }, 'Error while closing HTTP server');
    closeSharedRedis();
    void Promise.allSettled([closeQueue(), disconnectDatabase()])
      .then((results) => {
        for (const result of results) {
          if (result.status === 'rejected') {
            logger.error({ err: result.reason }, 'Error while closing a connection');
          }
        }
      })
      .then(() => flushSentry())
      .finally(() => process.exit(closeError ? 1 : exitCode));
  });
  server.closeIdleConnections();
}

process.on('SIGTERM', () => {
  shutdown('SIGTERM');
});
process.on('SIGINT', () => {
  shutdown('SIGINT');
});
process.on('unhandledRejection', (reason) => {
  logger.fatal({ err: reason }, 'Unhandled promise rejection');
  captureError(reason, { kind: 'unhandledRejection' });
  shutdown('unhandledRejection', 1);
});
process.on('uncaughtException', (error) => {
  logger.fatal({ err: error }, 'Uncaught exception');
  captureError(error, { kind: 'uncaughtException' });
  shutdown('uncaughtException', 1);
});

server.on('error', (error: NodeJS.ErrnoException) => {
  logger.fatal(
    { err: error },
    error.code === 'EADDRINUSE' ? `Port ${env.PORT} is already in use` : 'Server error',
  );
  process.exit(1);
});
