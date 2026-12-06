import { config as loadDotenv } from 'dotenv';
import { z } from 'zod';
import { isValidGstin } from '../utils/gstin.js';

// Load `.env` into process.env. Variables that are already set (CI, Docker, Vitest) win.
loadDotenv({ quiet: true });

const PLACEHOLDER_MARKER = 'change-me';

function isTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

const originSchema = z.string().transform((value, ctx) => {
  try {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol) || url.origin !== value.replace(/\/$/, '')) {
      throw new Error('not a bare origin');
    }
    return url.origin;
  } catch {
    ctx.addIssue({
      code: 'custom',
      message: `"${value}" is not a valid origin (expected e.g. https://app.example.com)`,
    });
    return z.NEVER;
  }
});

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    DATABASE_URL: z
      .string()
      .min(1)
      .refine((v) => /^postgres(ql)?:\/\//.test(v), 'must be a PostgreSQL connection string'),
    JWT_ACCESS_SECRET: z.string().min(32, 'must be at least 32 characters'),
    JWT_REFRESH_SECRET: z.string().min(32, 'must be at least 32 characters'),
    FRONTEND_ORIGINS: z
      .string()
      .default('')
      .transform((value) =>
        value
          .split(',')
          .map((origin) => origin.trim())
          .filter((origin) => origin.length > 0),
      )
      .pipe(z.array(originSchema)),
    LOG_LEVEL: z
      .enum(['trace', 'debug', 'info', 'warn', 'error', 'fatal', 'silent'])
      .default('info'),
    TRUST_PROXY: z.coerce.number().int().min(0).default(0),
    RATE_LIMIT_WINDOW_MS: z.coerce
      .number()
      .int()
      .positive()
      .default(15 * 60 * 1000),
    RATE_LIMIT_MAX: z.coerce.number().int().positive().default(300),
    API_DOCS_ENABLED: z.enum(['true', 'false']).optional(),

    // --- Authentication (Phase 2) ---
    ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().min(60).max(3600).default(900),
    REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(30),
    BCRYPT_ROUNDS: z.coerce.number().int().min(4).max(15).default(12),
    // Failed attempts allowed per IP per RATE_LIMIT_WINDOW_MS on login, register, password reset.
    AUTH_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(20),
    // Requests allowed per IP per RATE_LIMIT_WINDOW_MS on endpoints that send email.
    EMAIL_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(5),
    // --- Gym discovery (Phase 13) ---
    // Anonymous discovery requests (search, listing pages) per IP per RATE_LIMIT_WINDOW_MS.
    DISCOVERY_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(300),
    // Enquiries / trial requests a signed-in user may send per hour (all gyms together).
    ENQUIRY_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(10),
    // Web page that receives password-reset and email-verification links.
    APP_WEB_URL: originSchema.default('http://localhost:5173'),

    // --- Attendance (Phase 7) ---
    // Signs the rotating QR codes branches display for member self check-in.
    CHECK_IN_CODE_SECRET: z.string().min(32, 'must be at least 32 characters'),

    // --- Notifications (Phase 10) ---
    // BullMQ queue. Optional in development (deliveries then wait for a worker); required in
    // production.
    REDIS_URL: z
      .string()
      .refine((v) => /^rediss?:\/\//.test(v), 'must be a redis:// or rediss:// URL')
      .optional(),
    // SMTP email. Without SMTP_HOST, emails are written to the log (never in production).
    SMTP_HOST: z.string().min(1).optional(),
    SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(587),
    // true = TLS from the start (port 465); false = STARTTLS when the server offers it.
    SMTP_SECURE: z.enum(['true', 'false']).default('false'),
    SMTP_USER: z.string().min(1).optional(),
    SMTP_PASSWORD: z.string().min(1).optional(),
    EMAIL_FROM: z.string().min(3).default('GymConnect <no-reply@localhost>'),
    // Firebase Cloud Messaging (HTTP v1) service account. All three, or none (push is then
    // written to the log in development and skipped in production).
    FCM_PROJECT_ID: z.string().min(1).optional(),
    FCM_CLIENT_EMAIL: z.email().optional(),
    // PEM key; "\n" escapes are turned into newlines.
    FCM_PRIVATE_KEY: z
      .string()
      .min(1)
      .transform((v) => v.replace(/\\n/g, '\n'))
      .optional(),
    NOTIFICATION_RETENTION_DAYS: z.coerce.number().int().min(30).max(730).default(180),

    // --- Platform subscriptions (Phase 12) ---
    // Billing dates (trials, invoice periods, grace) are calendar days in this time zone.
    PLATFORM_TIMEZONE: z
      .string()
      .default('Asia/Kolkata')
      .refine(isTimeZone, 'must be an IANA time zone, e.g. Asia/Kolkata'),
    // Free trial of a new gym, in days (0 = none: the gym starts in its grace period).
    PLATFORM_TRIAL_DAYS: z.coerce.number().int().min(0).max(90).default(14),
    // Days after access ends (trial or paid period) before a gym becomes read-only.
    PLATFORM_GRACE_DAYS: z.coerce.number().int().min(0).max(90).default(7),
    // Renewal invoices are issued this many days before a paid period ends.
    PLATFORM_RENEWAL_NOTICE_DAYS: z.coerce.number().int().min(1).max(60).default(7),
    // Seller on platform invoices, and their number prefix: "GC/2026-27/00001".
    PLATFORM_INVOICE_PREFIX: z
      .string()
      .regex(/^[A-Z0-9]{1,10}$/, 'must be 1-10 capital letters or digits')
      .default('GC'),
    PLATFORM_LEGAL_NAME: z.string().trim().min(2).max(200).default('GymConnect'),
    PLATFORM_GSTIN: z.string().refine(isValidGstin, 'must be a valid GSTIN').optional(),

    // --- Operations (Phase 14) ---
    // Optional error tracking. Without a DSN nothing is sent anywhere.
    SENTRY_DSN: z.url({ protocol: /^https$/, error: 'must be an https:// Sentry DSN' }).optional(),
    SENTRY_ENVIRONMENT: z.string().trim().min(1).max(64).optional(),
    // The worker touches this file every few seconds; its Docker healthcheck reads the time.
    WORKER_HEARTBEAT_FILE: z.string().min(1).default('/tmp/gymconnect-worker-heartbeat'),
  })
  .superRefine((env, ctx) => {
    if ([env.JWT_ACCESS_SECRET, env.JWT_REFRESH_SECRET].includes(env.CHECK_IN_CODE_SECRET)) {
      ctx.addIssue({
        code: 'custom',
        path: ['CHECK_IN_CODE_SECRET'],
        message: 'must differ from the JWT secrets',
      });
    }
    const fcm = [env.FCM_PROJECT_ID, env.FCM_CLIENT_EMAIL, env.FCM_PRIVATE_KEY];
    if (fcm.some((v) => v !== undefined) && fcm.some((v) => v === undefined)) {
      ctx.addIssue({
        code: 'custom',
        path: ['FCM_PROJECT_ID'],
        message: 'set all of FCM_PROJECT_ID, FCM_CLIENT_EMAIL and FCM_PRIVATE_KEY, or none',
      });
    }
    if ((env.SMTP_USER === undefined) !== (env.SMTP_PASSWORD === undefined)) {
      ctx.addIssue({
        code: 'custom',
        path: ['SMTP_USER'],
        message: 'set both SMTP_USER and SMTP_PASSWORD, or neither',
      });
    }
    if (env.JWT_ACCESS_SECRET === env.JWT_REFRESH_SECRET) {
      ctx.addIssue({
        code: 'custom',
        path: ['JWT_REFRESH_SECRET'],
        message: 'must differ from JWT_ACCESS_SECRET',
      });
    }
    if (env.NODE_ENV === 'production') {
      if (env.BCRYPT_ROUNDS < 12) {
        ctx.addIssue({
          code: 'custom',
          path: ['BCRYPT_ROUNDS'],
          message: 'must be at least 12 in production',
        });
      }
      const secrets = [
        'JWT_ACCESS_SECRET',
        'JWT_REFRESH_SECRET',
        'CHECK_IN_CODE_SECRET',
        'DATABASE_URL',
      ] as const;
      // Behind Caddy (or any proxy) the client address comes from X-Forwarded-For; with 0 every
      // request would share the proxy's address, and one client could exhaust the rate limits.
      if (env.TRUST_PROXY < 1) {
        ctx.addIssue({
          code: 'custom',
          path: ['TRUST_PROXY'],
          message: 'must be at least 1 in production (the number of proxies in front of the API)',
        });
      }
      for (const key of ['REDIS_URL', 'SMTP_HOST'] as const) {
        if (!env[key]) {
          ctx.addIssue({ code: 'custom', path: [key], message: 'is required in production' });
        }
      }
      if (env.EMAIL_FROM.includes('@localhost')) {
        ctx.addIssue({
          code: 'custom',
          path: ['EMAIL_FROM'],
          message: 'must be a real sender address in production',
        });
      }
      for (const key of ['REDIS_URL', 'SMTP_PASSWORD'] as const) {
        if (env[key]?.includes(PLACEHOLDER_MARKER)) {
          ctx.addIssue({
            code: 'custom',
            path: [key],
            message: `still contains the "${PLACEHOLDER_MARKER}" placeholder from .env.example`,
          });
        }
      }
      for (const key of secrets) {
        if (env[key].includes(PLACEHOLDER_MARKER)) {
          ctx.addIssue({
            code: 'custom',
            path: [key],
            message: `still contains the "${PLACEHOLDER_MARKER}" placeholder from .env.example`,
          });
        }
      }
    }
  })
  .transform((env) => ({
    ...env,
    isProduction: env.NODE_ENV === 'production',
    isTest: env.NODE_ENV === 'test',
    smtpSecure: env.SMTP_SECURE === 'true',
    fcm:
      env.FCM_PROJECT_ID && env.FCM_CLIENT_EMAIL && env.FCM_PRIVATE_KEY
        ? {
            projectId: env.FCM_PROJECT_ID,
            clientEmail: env.FCM_CLIENT_EMAIL,
            privateKey: env.FCM_PRIVATE_KEY,
          }
        : null,
    // Swagger UI is on by default, but off in production unless explicitly enabled.
    apiDocsEnabled: env.API_DOCS_ENABLED
      ? env.API_DOCS_ENABLED === 'true'
      : env.NODE_ENV !== 'production',
  }));

export type Env = z.infer<typeof envSchema>;

/** Validates a raw environment object. Throws a readable error when it is invalid. */
export function parseEnv(source: NodeJS.ProcessEnv): Env {
  // An empty value means "not set" (Docker Compose passes `${OPTIONAL:-}` as an empty string).
  const defined = Object.fromEntries(Object.entries(source).filter(([, value]) => value !== ''));
  const result = envSchema.safeParse(defined);
  if (!result.success) {
    const details = result.error.issues
      .map((issue) => `  - ${issue.path.join('.') || '(root)'}: ${issue.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${details}`);
  }
  return result.data;
}

function loadEnv(): Env {
  try {
    return parseEnv(process.env);
  } catch (error) {
    // Fail fast with a clear message. Never print the values themselves (they may be secrets).
    // eslint-disable-next-line no-console
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}

export const env: Env = loadEnv();
