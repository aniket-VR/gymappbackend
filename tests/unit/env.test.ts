import { describe, expect, it } from 'vitest';
import { parseEnv } from '../../src/config/env.js';

const valid = {
  NODE_ENV: 'development',
  DATABASE_URL: 'postgresql://user:pw@localhost:5432/db',
  JWT_ACCESS_SECRET: 'a'.repeat(32),
  JWT_REFRESH_SECRET: 'b'.repeat(32),
  CHECK_IN_CODE_SECRET: 'c'.repeat(32),
  FRONTEND_ORIGINS: 'http://localhost:3000, https://dashboard.example.com/',
};

/** What production additionally requires (Phase 10: queue and email). */
const production = {
  ...valid,
  NODE_ENV: 'production',
  REDIS_URL: 'redis://:secret@redis.internal:6379',
  SMTP_HOST: 'smtp.example.com',
  EMAIL_FROM: 'Iron Temple <no-reply@example.com>',
};

describe('parseEnv', () => {
  it('accepts a valid environment and applies defaults', () => {
    const env = parseEnv(valid);

    expect(env.PORT).toBe(4000);
    expect(env.LOG_LEVEL).toBe('info');
    expect(env.TRUST_PROXY).toBe(0);
    expect(env.apiDocsEnabled).toBe(true);
    expect(env.FRONTEND_ORIGINS).toEqual([
      'http://localhost:3000',
      'https://dashboard.example.com',
    ]);
  });

  it('rejects missing required variables', () => {
    expect(() => parseEnv({})).toThrow(/DATABASE_URL/);
  });

  it('rejects JWT secrets shorter than 32 characters', () => {
    expect(() => parseEnv({ ...valid, JWT_ACCESS_SECRET: 'too-short' })).toThrow(
      /JWT_ACCESS_SECRET/,
    );
  });

  it('rejects identical access and refresh secrets', () => {
    expect(() => parseEnv({ ...valid, JWT_REFRESH_SECRET: valid.JWT_ACCESS_SECRET })).toThrow(
      /must differ/,
    );
  });

  it('requires a separate check-in code secret of at least 32 characters', () => {
    expect(() => parseEnv({ ...valid, CHECK_IN_CODE_SECRET: undefined })).toThrow(
      /CHECK_IN_CODE_SECRET/,
    );
    expect(() => parseEnv({ ...valid, CHECK_IN_CODE_SECRET: 'short' })).toThrow(
      /CHECK_IN_CODE_SECRET/,
    );
    expect(() => parseEnv({ ...valid, CHECK_IN_CODE_SECRET: valid.JWT_ACCESS_SECRET })).toThrow(
      /must differ from the JWT secrets/,
    );
  });

  it('rejects a non-PostgreSQL DATABASE_URL', () => {
    expect(() => parseEnv({ ...valid, DATABASE_URL: 'mysql://localhost/db' })).toThrow(
      /DATABASE_URL/,
    );
  });

  it.each(['*', 'localhost:3000', 'http://localhost:3000/some/path', 'ftp://example.com'])(
    'rejects invalid FRONTEND_ORIGINS entry %s',
    (origin) => {
      expect(() => parseEnv({ ...valid, FRONTEND_ORIGINS: origin })).toThrow(/FRONTEND_ORIGINS/);
    },
  );

  it('rejects placeholder secrets in production', () => {
    expect(() =>
      parseEnv({
        ...production,
        JWT_ACCESS_SECRET: 'change-me-' + 'x'.repeat(30),
      }),
    ).toThrow(/placeholder/);
  });

  it('does not print secret values in error messages', () => {
    try {
      parseEnv({ ...valid, JWT_ACCESS_SECRET: 'short-secret-value' });
      expect.unreachable();
    } catch (error) {
      expect((error as Error).message).not.toContain('short-secret-value');
    }
  });

  it('disables Swagger UI by default in production unless explicitly enabled', () => {
    expect(parseEnv(production).apiDocsEnabled).toBe(false);
    expect(parseEnv({ ...production, API_DOCS_ENABLED: 'true' }).apiDocsEnabled).toBe(true);
  });

  it('requires Redis, an SMTP server and a real sender in production', () => {
    for (const key of ['REDIS_URL', 'SMTP_HOST'] as const) {
      const without: Record<string, string> = { ...production };
      delete without[key];
      expect(() => parseEnv(without)).toThrow(new RegExp(key));
    }
    expect(() =>
      parseEnv({ ...production, EMAIL_FROM: 'GymConnect <no-reply@localhost>' }),
    ).toThrow(/EMAIL_FROM/);
    expect(() =>
      parseEnv({ ...production, REDIS_URL: 'redis://:change-me-redis@localhost:6379' }),
    ).toThrow(/placeholder/);
    // Development works without any of them (log transports, no queue).
    const dev = parseEnv(valid);
    expect(dev.REDIS_URL).toBeUndefined();
    expect(dev.fcm).toBeNull();
  });

  it('validates the notification settings', () => {
    expect(() => parseEnv({ ...valid, REDIS_URL: 'http://localhost:6379' })).toThrow(/REDIS_URL/);
    expect(() => parseEnv({ ...valid, SMTP_USER: 'apikey' })).toThrow(/SMTP_USER/);
    expect(() => parseEnv({ ...valid, FCM_PROJECT_ID: 'gymconnect' })).toThrow(/FCM_PROJECT_ID/);
    const env = parseEnv({
      ...valid,
      FCM_PROJECT_ID: 'gymconnect',
      FCM_CLIENT_EMAIL: 'push@gymconnect.iam.gserviceaccount.com',
      FCM_PRIVATE_KEY: '-----BEGIN PRIVATE KEY-----\\nabc\\n-----END PRIVATE KEY-----\\n',
    });
    expect(env.fcm?.privateKey).toBe(
      '-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----\n',
    );
  });

  it('validates the platform billing settings and defaults them', () => {
    expect(parseEnv(valid)).toMatchObject({
      PLATFORM_TIMEZONE: 'Asia/Kolkata',
      PLATFORM_TRIAL_DAYS: 14,
      PLATFORM_GRACE_DAYS: 7,
      PLATFORM_RENEWAL_NOTICE_DAYS: 7,
      PLATFORM_INVOICE_PREFIX: 'GC',
      PLATFORM_LEGAL_NAME: 'GymConnect',
    });
    expect(() => parseEnv({ ...valid, PLATFORM_TIMEZONE: 'Mars/Olympus' })).toThrow(
      /PLATFORM_TIMEZONE/,
    );
    expect(() => parseEnv({ ...valid, PLATFORM_GSTIN: '27AAPFU0939F1ZA' })).toThrow(
      /PLATFORM_GSTIN/,
    );
    expect(() => parseEnv({ ...valid, PLATFORM_INVOICE_PREFIX: 'gc/' })).toThrow(
      /PLATFORM_INVOICE_PREFIX/,
    );
    expect(() => parseEnv({ ...valid, PLATFORM_GRACE_DAYS: '91' })).toThrow(/PLATFORM_GRACE_DAYS/);
    expect(parseEnv({ ...valid, PLATFORM_GSTIN: '27AAPFU0939F1ZV' }).PLATFORM_GSTIN).toBe(
      '27AAPFU0939F1ZV',
    );
  });
});
