import { writeFile } from 'node:fs/promises';
import { Queue, Worker } from 'bullmq';
import { checkDatabaseConnection, disconnectDatabase } from './config/database.js';
import { env } from './config/env.js';
import { logger } from './config/logger.js';
import { createRedisConnection } from './config/redis.js';
import { captureError, flushSentry, initSentry } from './config/sentry.js';
import { isRowLevelSecurityEnforced } from './config/tenancy.js';
import { runBillingJobs } from './modules/billing/billing.renewals.js';
import { deliverOne, findDueDeliveries } from './modules/notifications/notifications.delivery.js';
import {
  closeQueue,
  DELIVERY_QUEUE,
  type DeliveryJob,
  enqueueDeliveries,
  SCHEDULE_QUEUE,
} from './modules/notifications/notifications.queue.js';
import { runReminders } from './modules/notifications/notifications.reminders.js';

// Background worker (`npm run worker`): sends notification deliveries, sweeps up any whose job
// was lost, and runs the hourly reminders. Run one or more next to the API; they coordinate
// through Redis (jobs) and PostgreSQL (each delivery is claimed atomically before sending).

const SWEEP_EVERY_MS = 15_000;
const SWEEP_BATCH = 500;
const RESCHEDULE_EVERY_MS = 5 * 60_000;
/** The heartbeat file's time is refreshed this often; Docker calls the worker unhealthy after 60 s. */
const HEARTBEAT_EVERY_MS = 10_000;

/** Writes the current time to WORKER_HEARTBEAT_FILE (best effort). */
async function heartbeat(): Promise<void> {
  try {
    await writeFile(env.WORKER_HEARTBEAT_FILE, String(Date.now()));
  } catch (err) {
    logger.warn({ err }, 'Could not write the worker heartbeat file');
  }
}

initSentry('worker');

async function main(): Promise<void> {
  const connection = createRedisConnection('worker');
  if (!connection) {
    logger.fatal('REDIS_URL is not set: the notification worker needs Redis');
    process.exit(1);
  }
  if (!(await checkDatabaseConnection())) {
    logger.fatal('Database is not reachable - check DATABASE_URL');
    process.exit(1);
  }
  if (!(await isRowLevelSecurityEnforced()) && env.isProduction) {
    logger.fatal('DATABASE_URL bypasses Row-Level Security; use the API role');
    process.exit(1);
  }

  const delivery = new Worker<DeliveryJob>(
    DELIVERY_QUEUE,
    async (job) => deliverOne(job.data.gymId, job.data.deliveryId),
    { connection: connection.duplicate(), concurrency: 10 },
  );

  const schedule = new Queue(SCHEDULE_QUEUE, { connection: connection.duplicate() });
  // Idempotent. Re-applied every few minutes, so the schedules come back on their own if Redis
  // loses its data while the worker keeps running.
  const ensureSchedules = async () => {
    await schedule.upsertJobScheduler('sweep', { every: SWEEP_EVERY_MS }, { name: 'sweep' });
    // Hourly, a few minutes past: each branch sends from its local reminder hour.
    await schedule.upsertJobScheduler('reminders', { pattern: '5 * * * *' }, { name: 'reminders' });
  };
  await ensureSchedules();
  const reschedule = setInterval(() => {
    ensureSchedules().catch((err: unknown) =>
      logger.warn({ err }, 'Could not refresh notification schedules'),
    );
  }, RESCHEDULE_EVERY_MS);

  const scheduled = new Worker(
    SCHEDULE_QUEUE,
    async (job) => {
      if (job.name === 'sweep') {
        await enqueueDeliveries(await findDueDeliveries(SWEEP_BATCH));
      } else if (job.name === 'reminders') {
        await runReminders();
        // Platform subscriptions: renewal invoices and billing alerts (daily, idempotent).
        await runBillingJobs();
      }
    },
    { connection: connection.duplicate(), concurrency: 1 },
  );

  for (const worker of [delivery, scheduled]) {
    worker.on('failed', (job, err) => {
      logger.error({ err, job: job?.name, id: job?.id }, 'Notification job failed');
      captureError(err, { job: job?.name, jobId: job?.id });
    });
    worker.on('error', (err) => {
      logger.error({ err }, 'Notification worker error');
      captureError(err, { kind: 'workerError' });
    });
  }
  // Only while both BullMQ workers run and Redis answers does the heartbeat move on.
  const beat = async () => {
    if (delivery.isRunning() && scheduled.isRunning() && (await connection.ping()) === 'PONG') {
      await heartbeat();
    }
  };
  await heartbeat();
  const heartbeatTimer = setInterval(() => {
    beat().catch((err: unknown) => logger.warn({ err }, 'Worker heartbeat check failed'));
  }, HEARTBEAT_EVERY_MS);
  logger.info('Notification worker started');

  let stopping = false;
  const stop = (signal: string) => {
    if (stopping) return;
    stopping = true;
    logger.info({ signal }, 'Notification worker stopping');
    clearInterval(reschedule);
    clearInterval(heartbeatTimer);
    setTimeout(() => process.exit(1), 30_000).unref();
    // close() waits for jobs in progress to finish (a delivery is never cut off midway).
    void Promise.allSettled([delivery.close(), scheduled.close(), schedule.close(), closeQueue()])
      .then(() => disconnectDatabase())
      .then(() => flushSentry())
      .finally(() => {
        connection.disconnect();
        process.exit(exitCode);
      });
  };
  let exitCode = 0;
  process.on('SIGTERM', () => stop('SIGTERM'));
  process.on('SIGINT', () => stop('SIGINT'));
  process.on('unhandledRejection', (reason) => {
    logger.fatal({ err: reason }, 'Unhandled promise rejection in the worker');
    captureError(reason, { kind: 'unhandledRejection' });
    exitCode = 1;
    stop('unhandledRejection');
  });
  process.on('uncaughtException', (error) => {
    logger.fatal({ err: error }, 'Uncaught exception in the worker');
    captureError(error, { kind: 'uncaughtException' });
    exitCode = 1;
    stop('uncaughtException');
  });
}

main().catch((err: unknown) => {
  logger.fatal({ err }, 'Notification worker failed to start');
  captureError(err, { kind: 'startup' });
  void flushSentry().finally(() => process.exit(1));
});
