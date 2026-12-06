import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';

describe('security headers and CORS', () => {
  const app = createApp();

  it('sets Helmet headers and hides the Express fingerprint', async () => {
    const res = await request(app).get('/api/v1/health');

    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['content-security-policy']).toBeDefined();
    expect(res.headers['strict-transport-security']).toBeDefined();
  });

  it('allows an origin listed in FRONTEND_ORIGINS', async () => {
    const res = await request(app).get('/api/v1/health').set('Origin', 'http://localhost:5173');
    expect(res.headers['access-control-allow-origin']).toBe('http://localhost:5173');
  });

  it('does not send CORS headers to an unlisted origin', async () => {
    const res = await request(app).get('/api/v1/health').set('Origin', 'https://evil.example.com');
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('answers preflight requests from an allowed origin', async () => {
    const res = await request(app)
      .options('/api/v1/health')
      .set('Origin', 'http://localhost:3000')
      .set('Access-Control-Request-Method', 'GET');

    expect(res.status).toBe(204);
    expect(res.headers['access-control-allow-origin']).toBe('http://localhost:3000');
  });
});

describe('Swagger / OpenAPI', () => {
  const app = createApp();

  it('serves Swagger UI at /api-docs', async () => {
    const res = await request(app).get('/api-docs/').redirects(1);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/html/);
    expect(res.text).toContain('swagger-ui');
  });

  it('serves an OpenAPI 3.1 document that describes the health endpoint', async () => {
    const res = await request(app).get('/api-docs.json');
    const doc = res.body as {
      openapi: string;
      paths: Record<string, { get: { responses: Record<string, unknown> } }>;
      components: { schemas: Record<string, unknown> };
    };

    expect(res.status).toBe(200);
    expect(doc.openapi).toBe('3.1.0');
    expect(Object.keys(doc.paths['/api/v1/health']?.get.responses ?? {})).toEqual(['200', '503']);
    expect(doc.components.schemas).toHaveProperty('ErrorResponse');
  });

  it('documents every auth and users endpoint, with bearer auth where required', async () => {
    const res = await request(app).get('/api-docs.json');
    const doc = res.body as {
      paths: Record<string, Record<string, { security?: unknown[] }>>;
      components: { securitySchemes: Record<string, unknown> };
    };

    for (const path of [
      'register',
      'login',
      'refresh',
      'logout',
      'logout-all',
      'change-password',
      'forgot-password',
      'reset-password',
      'verify-email',
      'resend-verification',
    ]) {
      expect(doc.paths).toHaveProperty([`/api/v1/auth/${path}`, 'post']);
    }
    expect(doc.paths['/api/v1/users/me']?.['get']?.security).toEqual([{ bearerAuth: [] }]);
    expect(doc.paths['/api/v1/users/me']?.['patch']?.security).toEqual([{ bearerAuth: [] }]);
    expect(doc.components.securitySchemes).toHaveProperty('bearerAuth');
    expect(doc.components.securitySchemes).toHaveProperty('refreshCookie');
  });

  it('documents every gym-scoped endpoint with bearer auth', async () => {
    const res = await request(app).get('/api-docs.json');
    const paths = (res.body as { paths: Record<string, Record<string, { security?: unknown }>> })
      .paths;
    const expected: [string, string][] = [
      ['/api/v1/roles', 'get'],
      ['/api/v1/gyms', 'post'],
      ['/api/v1/gyms/mine', 'get'],
      ['/api/v1/gyms/{gymId}', 'get'],
      ['/api/v1/gyms/{gymId}', 'patch'],
      ['/api/v1/gyms/{gymId}/branches', 'get'],
      ['/api/v1/gyms/{gymId}/branches', 'post'],
      ['/api/v1/gyms/{gymId}/branches/{branchId}', 'get'],
      ['/api/v1/gyms/{gymId}/branches/{branchId}', 'patch'],
      ['/api/v1/gyms/{gymId}/staff', 'get'],
      ['/api/v1/gyms/{gymId}/staff', 'post'],
      ['/api/v1/gyms/{gymId}/staff/{staffId}', 'patch'],
      ['/api/v1/gyms/{gymId}/staff/{staffId}', 'delete'],
      ['/api/v1/gyms/{gymId}/staff/{staffId}/profile', 'get'],
      ['/api/v1/gyms/{gymId}/staff/{staffId}/profile', 'patch'],
      ['/api/v1/gyms/{gymId}/trainers', 'get'],
      ['/api/v1/gyms/{gymId}/staff/{staffId}/trainer-profile', 'get'],
      ['/api/v1/gyms/{gymId}/staff/{staffId}/trainer-profile', 'post'],
      ['/api/v1/gyms/{gymId}/staff/{staffId}/trainer-profile', 'patch'],
      ['/api/v1/gyms/{gymId}/staff/{staffId}/trainer-profile', 'delete'],
      ['/api/v1/gyms/{gymId}/plans', 'get'],
      ['/api/v1/gyms/{gymId}/plans', 'post'],
      ['/api/v1/gyms/{gymId}/plans/{planId}', 'get'],
      ['/api/v1/gyms/{gymId}/plans/{planId}', 'patch'],
      ['/api/v1/gyms/{gymId}/members', 'get'],
      ['/api/v1/gyms/{gymId}/members', 'post'],
      ['/api/v1/gyms/{gymId}/members/{memberId}', 'get'],
      ['/api/v1/gyms/{gymId}/members/{memberId}', 'patch'],
      ['/api/v1/gyms/{gymId}/members/{memberId}/account-link', 'post'],
      ['/api/v1/gyms/{gymId}/members/{memberId}/account-link', 'delete'],
      ['/api/v1/gyms/{gymId}/members/{memberId}/subscriptions', 'get'],
      ['/api/v1/gyms/{gymId}/members/{memberId}/subscriptions', 'post'],
      ['/api/v1/gyms/{gymId}/subscriptions/{subscriptionId}', 'get'],
      ['/api/v1/gyms/{gymId}/subscriptions/{subscriptionId}/cancel', 'post'],
      ['/api/v1/gyms/{gymId}/subscriptions/{subscriptionId}/freezes', 'post'],
      ['/api/v1/gyms/{gymId}/subscriptions/{subscriptionId}/freezes/{freezeId}', 'delete'],
      ['/api/v1/gyms/{gymId}/pt-packages', 'get'],
      ['/api/v1/gyms/{gymId}/pt-packages', 'post'],
      ['/api/v1/gyms/{gymId}/pt-packages/{packageId}', 'get'],
      ['/api/v1/gyms/{gymId}/pt-packages/{packageId}', 'patch'],
      ['/api/v1/gyms/{gymId}/members/{memberId}/pt-credits', 'get'],
      ['/api/v1/gyms/{gymId}/members/{memberId}/pt-credits', 'post'],
      ['/api/v1/gyms/{gymId}/members/{memberId}/assigned-trainer', 'put'],
      ['/api/v1/gyms/{gymId}/subscriptions/{subscriptionId}/pt-credit', 'post'],
      ['/api/v1/gyms/{gymId}/pt-credits/{creditId}', 'get'],
      ['/api/v1/gyms/{gymId}/pt-credits/{creditId}', 'patch'],
      ['/api/v1/gyms/{gymId}/pt-credits/{creditId}/cancel', 'post'],
      ['/api/v1/gyms/{gymId}/pt-credits/{creditId}/sessions', 'post'],
      ['/api/v1/gyms/{gymId}/pt-credits/{creditId}/sessions/{sessionId}/void', 'post'],
      ['/api/v1/gyms/{gymId}/my-clients', 'get'],
      ['/api/v1/gyms/{gymId}/my-clients/{memberId}', 'get'],
      ['/api/v1/gyms/{gymId}/check-ins', 'get'],
      ['/api/v1/gyms/{gymId}/check-ins', 'post'],
      ['/api/v1/gyms/{gymId}/check-ins/eligibility', 'get'],
      ['/api/v1/gyms/{gymId}/check-ins/code', 'get'],
      ['/api/v1/gyms/{gymId}/check-ins/{checkInId}', 'get'],
      ['/api/v1/gyms/{gymId}/check-ins/{checkInId}/void', 'post'],
      ['/api/v1/users/me/check-ins', 'get'],
      ['/api/v1/users/me/check-ins', 'post'],
      ['/api/v1/gyms/{gymId}/payments', 'get'],
      ['/api/v1/gyms/{gymId}/payments', 'post'],
      ['/api/v1/gyms/{gymId}/payments/refunds', 'post'],
      ['/api/v1/gyms/{gymId}/payments/{paymentId}', 'get'],
      ['/api/v1/gyms/{gymId}/payments/{paymentId}/receipt', 'get'],
      ['/api/v1/gyms/{gymId}/payments/{paymentId}/void', 'post'],
      ['/api/v1/gyms/{gymId}/dues', 'get'],
      ['/api/v1/gyms/{gymId}/expense-categories', 'get'],
      ['/api/v1/gyms/{gymId}/expense-categories', 'post'],
      ['/api/v1/gyms/{gymId}/expense-categories/{categoryId}', 'patch'],
      ['/api/v1/gyms/{gymId}/expenses', 'get'],
      ['/api/v1/gyms/{gymId}/expenses', 'post'],
      ['/api/v1/gyms/{gymId}/expenses/{expenseId}', 'get'],
      ['/api/v1/gyms/{gymId}/expenses/{expenseId}/void', 'post'],
      ['/api/v1/gyms/{gymId}/staff/{staffId}/pay', 'get'],
      ['/api/v1/gyms/{gymId}/staff/{staffId}/pay', 'put'],
      ['/api/v1/gyms/{gymId}/payroll', 'get'],
      ['/api/v1/gyms/{gymId}/payroll/salary-payouts', 'post'],
      ['/api/v1/gyms/{gymId}/payroll/commission-payouts', 'post'],
      ['/api/v1/gyms/{gymId}/pt-commission', 'get'],
      ['/api/v1/gyms/{gymId}/my-pay', 'get'],
      ['/api/v1/gyms/{gymId}/notification-settings', 'get'],
      ['/api/v1/gyms/{gymId}/notification-settings', 'patch'],
      ['/api/v1/gyms/{gymId}/notifications', 'get'],
      ['/api/v1/gyms/{gymId}/reports/dashboard', 'get'],
      ['/api/v1/gyms/{gymId}/reports/collections', 'get'],
      ['/api/v1/gyms/{gymId}/reports/profit-and-loss', 'get'],
      ['/api/v1/gyms/{gymId}/reports/gst', 'get'],
      ['/api/v1/gyms/{gymId}/reports/memberships', 'get'],
      ['/api/v1/gyms/{gymId}/reports/plans', 'get'],
      ['/api/v1/gyms/{gymId}/reports/attendance', 'get'],
      ['/api/v1/gyms/{gymId}/reports/inactive-members', 'get'],
      ['/api/v1/gyms/{gymId}/reports/trainers', 'get'],
      ['/api/v1/users/me/notifications', 'get'],
      ['/api/v1/users/me/notifications/{notificationId}/read', 'post'],
      ['/api/v1/users/me/notifications/read-all', 'post'],
      ['/api/v1/users/me/notifications/preferences', 'get'],
      ['/api/v1/users/me/notifications/preferences', 'patch'],
      ['/api/v1/users/me/notifications/push-devices', 'post'],
      ['/api/v1/users/me/notifications/push-devices/unregister', 'post'],
      ['/api/v1/users/me/payments', 'get'],
      ['/api/v1/users/me/payments/{paymentId}/receipt', 'get'],
      ['/api/v1/users/me/memberships', 'get'],
      ['/api/v1/users/me/memberships/{memberId}', 'delete'],
      ['/api/v1/admin/gyms', 'get'],
      ['/api/v1/admin/gyms/{gymId}/status', 'patch'],
      ['/api/v1/gyms/{gymId}/billing', 'get'],
      ['/api/v1/gyms/{gymId}/billing/plans', 'get'],
      ['/api/v1/gyms/{gymId}/billing/invoices', 'get'],
      ['/api/v1/gyms/{gymId}/billing/invoices/{invoiceId}', 'get'],
      ['/api/v1/gyms/{gymId}/billing/plan-requests', 'get'],
      ['/api/v1/gyms/{gymId}/billing/plan-requests', 'post'],
      ['/api/v1/gyms/{gymId}/billing/plan-requests/{requestId}/cancel', 'post'],
      ['/api/v1/admin/platform-plans', 'get'],
      ['/api/v1/admin/platform-plans', 'post'],
      ['/api/v1/admin/platform-plans/{planId}', 'patch'],
      ['/api/v1/admin/gyms/{gymId}/billing', 'get'],
      ['/api/v1/admin/gyms/{gymId}/billing', 'patch'],
      ['/api/v1/admin/gyms/{gymId}/platform-invoices', 'post'],
      ['/api/v1/admin/platform-invoices', 'get'],
      ['/api/v1/admin/platform-invoices/{invoiceId}', 'get'],
      ['/api/v1/admin/platform-invoices/{invoiceId}/payment', 'post'],
      ['/api/v1/admin/platform-invoices/{invoiceId}/void', 'post'],
      ['/api/v1/admin/platform-plan-requests', 'get'],
      ['/api/v1/admin/platform-plan-requests/{requestId}/decline', 'post'],
      ['/api/v1/gyms/{gymId}/branches/{branchId}/listing', 'get'],
      ['/api/v1/gyms/{gymId}/branches/{branchId}/listing', 'put'],
      ['/api/v1/gyms/{gymId}/branches/{branchId}/listing/publish', 'post'],
      ['/api/v1/gyms/{gymId}/branches/{branchId}/listing/unpublish', 'post'],
      ['/api/v1/gyms/{gymId}/leads', 'get'],
      ['/api/v1/gyms/{gymId}/leads/{leadId}', 'get'],
      ['/api/v1/gyms/{gymId}/leads/{leadId}', 'patch'],
      ['/api/v1/gyms/{gymId}/leads/{leadId}/convert', 'post'],
      ['/api/v1/users/me/enquiries', 'get'],
      ['/api/v1/users/me/enquiries/{leadId}/withdraw', 'post'],
      ['/api/v1/discover/listings/{slug}/enquiries', 'post'],
    ];
    for (const [path, method] of expected) {
      expect(paths[path]?.[method]?.security, `${method} ${path}`).toEqual([{ bearerAuth: [] }]);
    }
  });

  it('documents public discovery without authentication', async () => {
    const res = await request(app).get('/api-docs.json');
    const paths = (res.body as { paths: Record<string, Record<string, { security?: unknown }>> })
      .paths;
    for (const path of [
      '/api/v1/discover/listings',
      '/api/v1/discover/listings/{slug}',
      '/api/v1/discover/cities',
    ]) {
      expect(paths[path]?.['get'], path).toBeDefined();
      expect(paths[path]?.['get']?.security, path).toBeUndefined();
    }
  });

  it('documents 402 SUBSCRIPTION_READ_ONLY on every gym-scoped write, and only there', async () => {
    const res = await request(app).get('/api-docs.json');
    const paths = (
      res.body as { paths: Record<string, Record<string, { responses: Record<string, unknown> }>> }
    ).paths;
    let writes = 0;
    for (const [path, item] of Object.entries(paths)) {
      for (const [method, operation] of Object.entries(item)) {
        const gymWrite = path.startsWith('/api/v1/gyms/{gymId}') && method !== 'get';
        if (gymWrite) writes += 1;
        expect('402' in operation.responses, `${method} ${path}`).toBe(gymWrite);
      }
    }
    expect(writes).toBeGreaterThan(40);
  });
});
