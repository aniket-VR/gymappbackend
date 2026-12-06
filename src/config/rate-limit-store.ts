import { RedisStore } from 'rate-limit-redis';
import { sharedRedis } from './redis.js';

// Rate-limit counters live in Redis when REDIS_URL is set (required in production), so every API
// instance shares them and a restart does not reset them. Without Redis (development, tests)
// each limiter counts in this process's memory.

/** A store for one limiter (keys `rl:<name>:<client>`), or undefined for the in-memory one. */
export function rateLimitStore(name: string): RedisStore | undefined {
  const client = sharedRedis();
  if (!client) return undefined;
  return new RedisStore({
    prefix: `rl:${name}:`,
    sendCommand: (command: string, ...args: string[]) =>
      client.call(command, ...args) as Promise<number | string>,
  });
}
