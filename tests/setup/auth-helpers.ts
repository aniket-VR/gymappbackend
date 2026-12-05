import type { Express } from 'express';
import request from 'supertest';
import { expect, vi } from 'vitest';
import { mailer, type EmailMessage } from '../../src/integrations/mailer.js';
import type { ApiErrorResponse } from '../../src/types/api.js';

export const WEB_ORIGIN = 'http://localhost:5173';
export const PASSWORD = 'correct-horse-battery';

export interface SessionBody {
  data: {
    user: { id: string; email: string; emailVerified: boolean; platformRole: string | null };
    tokenType: 'Bearer';
    accessToken: string;
    accessTokenExpiresIn: number;
    refreshToken?: string;
    refreshTokenExpiresAt: string;
  };
}

let counter = 0;

/** Registers a fresh mobile user and returns its session. */
export async function registerMobileUser(app: Express, overrides: Record<string, unknown> = {}) {
  counter += 1;
  const email = `user${counter}-${Date.now()}@example.com`;
  const res = await request(app)
    .post('/api/v1/auth/register')
    .send({ email, password: PASSWORD, fullName: 'Test User', clientType: 'mobile', ...overrides });
  expect(res.status).toBe(201);
  const body = res.body as SessionBody;
  return { email, ...body.data, refreshToken: body.data.refreshToken ?? '' };
}

/** Captures outgoing emails. Call in beforeEach; vi.restoreAllMocks() in afterEach. */
export function captureEmails(): EmailMessage[] {
  const sent: EmailMessage[] = [];
  vi.spyOn(mailer, 'send').mockImplementation((message) => {
    sent.push(message);
    return Promise.resolve();
  });
  return sent;
}

export function tokenFromEmail(message: EmailMessage | undefined): string {
  const token = /#token=([A-Za-z0-9_-]{43})/.exec(message?.text ?? '')?.[1];
  if (!token) throw new Error('No token found in email');
  return token;
}

/** Returns the `gc_refresh` Set-Cookie header (or undefined). */
export function refreshCookieHeader(res: request.Response): string | undefined {
  const raw = res.headers['set-cookie'] as unknown;
  const cookies = Array.isArray(raw) ? (raw as string[]) : [];
  return cookies.find((cookie) => cookie.startsWith('gc_refresh='));
}

/** Extracts `gc_refresh=<value>` for sending back in a Cookie header. */
export function cookiePair(setCookie: string | undefined): string {
  const pair = setCookie?.split(';')[0];
  if (!pair) throw new Error('No refresh cookie');
  return pair;
}

/** Typed accessors for Supertest's untyped `res.body`. */
export function errorOf(res: request.Response): ApiErrorResponse['error'] {
  return (res.body as ApiErrorResponse).error;
}

export function dataOf(res: request.Response): Record<string, unknown> {
  return (res.body as { data: Record<string, unknown> }).data;
}
