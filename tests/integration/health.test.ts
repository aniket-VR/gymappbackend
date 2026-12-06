import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app.js';
import { appInfo } from '../../src/config/app-info.js';
import { appliedMigrationNames, checkDatabaseConnection } from '../../src/config/database.js';
import {
  expectedMigrations,
  markShuttingDown,
  resetShutdownState,
} from '../../src/modules/health/health.service.js';

// The health endpoint is tested against a mocked database check so these tests are fast and
// deterministic. Real connectivity is covered in database.test.ts.
vi.mock('../../src/config/database.js', () => ({
  checkDatabaseConnection: vi.fn(),
  appliedMigrationNames: vi.fn(),
  disconnectDatabase: vi.fn(),
  prisma: {},
}));

const mockedCheck = vi.mocked(checkDatabaseConnection);
const mockedApplied = vi.mocked(appliedMigrationNames);

describe('GET /api/v1/health', () => {
  const app = createApp();

  beforeEach(() => {
    mockedCheck.mockReset();
  });

  it('returns 200 with status, database, version and timestamp when the database is up', async () => {
    mockedCheck.mockResolvedValue(true);
    const before = Date.now();

    const res = await request(app).get('/api/v1/health');

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/application\/json/);
    expect(res.body).toEqual({
      data: {
        status: 'ok',
        database: 'up',
        version: appInfo.version,
        timestamp: expect.any(String) as string,
      },
    });

    const data = (res.body as { data: { timestamp: string } }).data;
    const timestamp = new Date(data.timestamp);
    expect(data.timestamp).toMatch(/Z$/); // UTC
    expect(timestamp.getTime()).toBeGreaterThanOrEqual(before);
    expect(timestamp.getTime()).toBeLessThanOrEqual(Date.now());
  });

  it('returns 503 with status "degraded" when the database is down', async () => {
    mockedCheck.mockResolvedValue(false);

    const res = await request(app).get('/api/v1/health');

    expect(res.status).toBe(503);
    expect(res.body).toMatchObject({ data: { status: 'degraded', database: 'down' } });
  });

  it('does not require authentication', async () => {
    mockedCheck.mockResolvedValue(true);
    const res = await request(app).get('/api/v1/health');
    expect(res.status).not.toBe(401);
  });

  it('returns a generated X-Request-Id header', async () => {
    mockedCheck.mockResolvedValue(true);
    const res = await request(app).get('/api/v1/health');
    expect(res.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('reuses a safe client-supplied X-Request-Id and replaces an unsafe one', async () => {
    mockedCheck.mockResolvedValue(true);

    const safe = await request(app).get('/api/v1/health').set('X-Request-Id', 'client-req-12345');
    expect(safe.headers['x-request-id']).toBe('client-req-12345');

    const unsafe = await request(app)
      .get('/api/v1/health')
      .set('X-Request-Id', 'bad id with spaces');
    expect(unsafe.headers['x-request-id']).not.toBe('bad id with spaces');
    expect(unsafe.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe('liveness and readiness probes', () => {
  const app = createApp();
  const all = expectedMigrations() ?? [];

  beforeEach(() => {
    mockedCheck.mockReset();
    mockedApplied.mockReset();
    resetShutdownState();
  });

  it('knows the migrations this build ships with', () => {
    expect(all.length).toBeGreaterThan(10);
    expect(all).toContain('20261218000000_harden_migration_history');
    expect([...all].sort()).toEqual(all);
    expect(expectedMigrations(new URL('file:///no/such/folder/'))).toBeNull();
  });

  it('liveness answers without touching any dependency', async () => {
    const res = await request(app).get('/api/v1/health/live');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ data: { status: 'ok' } });
    expect(res.headers['cache-control']).toBe('no-store');
    expect(mockedCheck).not.toHaveBeenCalled();
  });

  it('is not ready while a migration of this build is missing, and ready once applied', async () => {
    mockedCheck.mockResolvedValue(true);
    mockedApplied.mockResolvedValue(all.slice(0, -1));
    const pending = await request(app).get('/api/v1/health/ready');
    expect(pending.status).toBe(503);
    expect(pending.body).toEqual({
      data: {
        status: 'not_ready',
        checks: {
          database: 'up',
          migrations: 'pending',
          redis: 'not_configured',
          shuttingDown: false,
        },
      },
    });

    mockedApplied.mockResolvedValue([...all, 'an_older_extra_one']);
    const ready = await request(app).get('/api/v1/health/ready');
    expect(ready.status).toBe(200);
    expect(ready.body).toMatchObject({
      data: { status: 'ready', checks: { migrations: 'applied' } },
    });
    // Confirmed once: not read again.
    mockedApplied.mockClear();
    expect((await request(app).get('/api/v1/health/ready')).status).toBe(200);
    expect(mockedApplied).not.toHaveBeenCalled();
  });

  it('is not ready without the database or while shutting down', async () => {
    mockedCheck.mockResolvedValue(false);
    const down = await request(app).get('/api/v1/health/ready');
    expect(down.status).toBe(503);
    expect(down.body).toEqual({
      data: {
        status: 'not_ready',
        checks: {
          database: 'down',
          migrations: 'unknown',
          redis: 'not_configured',
          shuttingDown: false,
        },
      },
    });
    expect(mockedApplied).not.toHaveBeenCalled();

    mockedCheck.mockResolvedValue(true);
    mockedApplied.mockResolvedValue(all);
    markShuttingDown();
    const draining = await request(app).get('/api/v1/health/ready');
    expect(draining.status).toBe(503);
    expect(draining.body).toMatchObject({ data: { checks: { shuttingDown: true } } });
  });

  it('is never rate limited', async () => {
    for (let i = 0; i < 5; i += 1) {
      const res = await request(app).get('/api/v1/health/live');
      expect(res.headers['ratelimit']).toBeUndefined();
    }
  });
});
