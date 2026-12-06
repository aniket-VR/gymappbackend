import { Redis } from 'ioredis';
import { env } from './env.js';

/**
 * A new Redis connection (REDIS_URL), or null when Redis is not configured (development and tests
 * only; production requires it).
 * - `worker`: BullMQ workers need maxRetriesPerRequest: null, so blocking commands wait out
 *   reconnects.
 * - `producer` (the API): fail fast while Redis is down instead of queueing commands in memory;
 *   the worker's sweep sends whatever could not be queued.
 */
export function createRedisConnection(mode: 'worker' | 'producer'): Redis | null {
  if (!env.REDIS_URL) return null;
  return mode === 'worker'
    ? new Redis(env.REDIS_URL, { maxRetriesPerRequest: null })
    : new Redis(env.REDIS_URL, { maxRetriesPerRequest: 1, enableOfflineQueue: false });
}
