import { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import { logger } from '../../config/logger.js';
import { createRedisConnection } from '../../config/redis.js';

export const DELIVERY_QUEUE = 'notification-delivery';
export const SCHEDULE_QUEUE = 'notification-schedule';

export interface DeliveryJob {
  gymId: string;
  deliveryId: string;
}

let connection: Redis | null | undefined;
let deliveryQueue: Queue<DeliveryJob> | null = null;

/** The delivery queue, or null without Redis (deliveries then wait for the worker's sweep). */
function queue(): Queue<DeliveryJob> | null {
  if (connection === undefined) {
    connection = createRedisConnection('producer');
    if (connection) {
      // Errors surface on enqueue; keep ioredis from logging unhandled "error" events.
      connection.on('error', (err: unknown) => logger.warn({ err }, 'Redis connection error'));
      deliveryQueue = new Queue<DeliveryJob>(DELIVERY_QUEUE, { connection });
    }
  }
  return deliveryQueue;
}

/**
 * Asks the worker to send these deliveries now. Best effort: the rows are already committed, and
 * the worker's sweep sends anything whose job was lost (Redis down, API crash). The job id
 * includes the attempt number, so a sweep and the API never queue the same attempt twice.
 */
export async function enqueueDeliveries(
  deliveries: { id: string; gymId: string; attempts: number }[],
): Promise<void> {
  const q = queue();
  if (!q || deliveries.length === 0) return;
  try {
    await q.addBulk(
      deliveries.map((d) => ({
        name: 'deliver',
        data: { gymId: d.gymId, deliveryId: d.id },
        opts: {
          jobId: `${d.id}-${d.attempts}`,
          removeOnComplete: { count: 1000 },
          removeOnFail: { count: 1000 },
        },
      })),
    );
  } catch (err) {
    logger.warn({ err, count: deliveries.length }, 'Could not queue notification deliveries');
  }
}

export async function closeQueue(): Promise<void> {
  await deliveryQueue?.close();
  connection?.disconnect();
}
