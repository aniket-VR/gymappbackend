import { describe, expect, it } from 'vitest';
import { captureError, scrubBreadcrumb, scrubEvent } from '../../src/config/sentry.js';

describe('error-tracking scrubbing', () => {
  it('removes headers, cookies, bodies, query strings and user data', () => {
    const event = scrubEvent({
      type: undefined,
      request: {
        method: 'POST',
        url: 'https://api.example.com/api/v1/auth/reset-password?token=secret-token',
        headers: { authorization: 'Bearer abc', cookie: 'gc_refresh=xyz' },
        cookies: { gc_refresh: 'xyz' },
        data: { password: 'hunter2', email: 'asha@example.com' },
        query_string: 'token=secret-token',
      },
      user: { id: 'u1', email: 'asha@example.com', ip_address: '203.0.113.7' },
      server_name: 'vps-1',
      breadcrumbs: [
        { category: 'console', message: 'user asha@example.com logged in' },
        {
          category: 'http',
          data: { url: 'https://fcm.googleapis.com/send?key=abc', method: 'POST' },
        },
      ],
    });

    expect(event.request).toEqual({
      method: 'POST',
      url: 'https://api.example.com/api/v1/auth/reset-password',
    });
    expect(event.user).toBeUndefined();
    expect(event.server_name).toBeUndefined();
    expect(event.breadcrumbs).toEqual([
      { category: 'http', data: { url: 'https://fcm.googleapis.com/send', method: 'POST' } },
    ]);
    const text = JSON.stringify(event);
    for (const secret of ['secret-token', 'hunter2', 'asha@', 'xyz', 'Bearer', '203.0.113.7']) {
      expect(text).not.toContain(secret);
    }
  });

  it('keeps breadcrumbs without URLs as they are', () => {
    const crumb = { category: 'navigation', message: 'job started' };
    expect(scrubBreadcrumb(crumb)).toEqual(crumb);
    expect(scrubBreadcrumb({ category: 'console', message: 'x' })).toBeNull();
  });

  it('does nothing without a DSN', () => {
    expect(() => captureError(new Error('boom'), { requestId: 'r1' })).not.toThrow();
  });
});
