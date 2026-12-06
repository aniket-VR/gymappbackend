import { Redis } from 'ioredis';
import { env } from './env.js';
import { logger } from './logger.js';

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

let shared: Redis | null | undefined;

/**
 * The API's shared fail-fast connection (rate-limit counters, readiness checks), or null without
 * REDIS_URL. Created on first use; errors surface on each command.
 */
export function sharedRedis(): Redis | null {
  if (shared === undefined) {
    shared = createRedisConnection('producer');
    shared?.on('error', (err: unknown) => logger.warn({ err }, 'Redis connection error'));
  }
  return shared;
}

/** Closes the shared connection (graceful shutdown). */
export function closeSharedRedis(): void {
  shared?.disconnect();
  shared = undefined;
}

/** True when Redis answers PING within `timeoutMs`. Never throws. */
export async function pingRedis(client: Redis, timeoutMs = 1_000): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('redis ping timed out')), timeoutMs);
    });
    return (await Promise.race([client.ping(), timeout])) === 'PONG';
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}
