import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createRateLimiter } from '../../src/middlewares/rateLimiter.js';
import { createTestApp } from '../helpers.js';

// A stand-in for Redis that understands the commands rate-limit-redis sends, shared by every
// limiter in this file: like one Redis server shared by several API instances.
const fake = vi.hoisted(() => {
  const counters = new Map<string, number>();
  const scripts = new Map<string, 'increment' | 'get'>();
  const state = { failing: false, commands: [] as string[][] };
  const call = (command: string, ...args: string[]): Promise<unknown> => {
    state.commands.push([command, ...args]);
    if (state.failing) return Promise.reject(new Error('connect ECONNREFUSED redis:6379'));
    if (command === 'SCRIPT' && args[0] === 'LOAD') {
      const sha = `sha${scripts.size}`;
      scripts.set(sha, (args[1] ?? '').includes('INCR') ? 'increment' : 'get');
      return Promise.resolve(sha);
    }
    if (command === 'EVALSHA') {
      const [sha, , key = '', windowMs = '0'] = args;
      const kind = scripts.get(sha ?? '');
      if (!kind) return Promise.reject(new Error('NOSCRIPT No matching script'));
      if (kind === 'increment') counters.set(key, (counters.get(key) ?? 0) + 1);
      return Promise.resolve([counters.get(key) ?? 0, Number(windowMs)]);
    }
    if (command === 'DECR') {
      counters.set(args[0] ?? '', (counters.get(args[0] ?? '') ?? 1) - 1);
      return Promise.resolve(counters.get(args[0] ?? ''));
    }
    if (command === 'DEL') return Promise.resolve(Number(counters.delete(args[0] ?? '')));
    return Promise.reject(new Error(`unexpected command ${command}`));
  };
  return { counters, scripts, state, client: { call, on: () => undefined } };
});

vi.mock('../../src/config/redis.js', () => ({
  sharedRedis: () => fake.client,
  closeSharedRedis: () => undefined,
  pingRedis: () => Promise.resolve(true),
  createRedisConnection: () => null,
}));

const instance = (name: string, limit: number) =>
  createTestApp(
    (a) => {
      a.get('/limited', (_req, res) => {
        res.json({ ok: true });
      });
    },
    createRateLimiter(name, { limit, windowMs: 60_000 }),
  );

describe('rate limits shared through Redis', () => {
  beforeEach(() => {
    fake.counters.clear();
    fake.state.failing = false;
    fake.state.commands.length = 0;
  });

  it('counts across API instances, per limiter', async () => {
    const first = instance('login', 3);
    const second = instance('login', 3);
    const other = instance('signup', 3);

    expect((await request(first).get('/limited')).status).toBe(200);
    expect((await request(second).get('/limited')).status).toBe(200);
    expect((await request(first).get('/limited')).status).toBe(200);
    // The fourth request is refused, whichever instance gets it.
    const refused = await request(second).get('/limited');
    expect(refused.status).toBe(429);
    expect((refused.body as { error: { code: string } }).error.code).toBe('TOO_MANY_REQUESTS');
    // Another limiter keeps its own counter.
    expect((await request(other).get('/limited')).status).toBe(200);

    const keys = [...fake.counters.keys()];
    expect(keys.some((k) => k.startsWith('rl:login:'))).toBe(true);
    expect(keys.some((k) => k.startsWith('rl:signup:'))).toBe(true);
    expect(fake.counters.get(keys.find((k) => k.startsWith('rl:login:')) ?? '')).toBe(4);
  });

  it('lets requests through when Redis cannot be reached', async () => {
    const app = instance('outage', 1);
    fake.state.failing = true;
    for (let i = 0; i < 3; i += 1) {
      expect((await request(app).get('/limited')).status).toBe(200);
    }
    // Back up: counting resumes (the scripts are loaded again).
    fake.state.failing = false;
    expect((await request(app).get('/limited')).status).toBe(200);
    expect((await request(app).get('/limited')).status).toBe(429);
  });
});
