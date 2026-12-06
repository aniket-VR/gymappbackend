import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { captureError } from '../../src/config/sentry.js';
import { NotFoundError } from '../../src/utils/errors.js';
import { createTestApp } from '../helpers.js';

vi.mock('../../src/config/sentry.js', () => ({
  captureError: vi.fn(),
  initSentry: vi.fn(),
  flushSentry: vi.fn(),
}));

const captured = vi.mocked(captureError);

describe('error tracking from the API', () => {
  const app = createTestApp((a) => {
    a.post('/gyms/:gymId/boom', () => {
      throw new Error('database exploded');
    });
    a.get('/missing', () => {
      throw new NotFoundError();
    });
  });

  it('reports unexpected errors with ids only, never the request itself', async () => {
    const res = await request(app)
      .post('/gyms/0190a0a0-0000-7000-8000-000000000000/boom?token=secret')
      .set('Authorization', 'Bearer secret-token')
      .send({ password: 'hunter2' });
    expect(res.status).toBe(500);
    expect(captured).toHaveBeenCalledTimes(1);
    const [error, context] = captured.mock.calls[0] ?? [];
    expect((error as Error).message).toBe('database exploded');
    expect(context).toEqual({
      requestId: res.headers['x-request-id'],
      method: 'POST',
      route: '/gyms/:gymId/boom',
    });
    expect(JSON.stringify(context)).not.toMatch(/secret|hunter2/);
  });

  it('does not report client errors', async () => {
    captured.mockClear();
    expect((await request(app).get('/missing')).status).toBe(404);
    expect(captured).not.toHaveBeenCalled();
  });
});
