import { JWT } from 'google-auth-library';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';

export interface PushMessage {
  /** FCM registration token of one app install. */
  token: string;
  title: string;
  body: string;
  /** String values only (FCM data payload). */
  data: Record<string, string>;
}

/**
 * - SENT: accepted by FCM.
 * - INVALID_TOKEN: the install is gone or the token is not valid; forget the device.
 * - RETRY: temporary failure (network, quota, FCM unavailable).
 * - REJECTED: permanent failure for this message (e.g. payload refused).
 */
export type PushResult = 'SENT' | 'INVALID_TOKEN' | 'RETRY' | 'REJECTED';

const FCM_SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';
let client: JWT | null = null;

/** Interprets an FCM HTTP v1 error response. Exported for unit tests. */
export function fcmResult(status: number, errorCode: string | undefined): PushResult {
  if (status >= 200 && status < 300) return 'SENT';
  if (errorCode === 'UNREGISTERED' || status === 404) return 'INVALID_TOKEN';
  if (errorCode === 'INVALID_ARGUMENT' || status === 400) return 'INVALID_TOKEN';
  if (errorCode === 'SENDER_ID_MISMATCH') return 'INVALID_TOKEN';
  if (status === 429 || status >= 500) return 'RETRY';
  return 'REJECTED';
}

async function sendFcm(
  fcm: NonNullable<typeof env.fcm>,
  message: PushMessage,
): Promise<PushResult> {
  client ??= new JWT({ email: fcm.clientEmail, key: fcm.privateKey, scopes: [FCM_SCOPE] });
  const { token: accessToken } = await client.getAccessToken();
  if (!accessToken) return 'RETRY';
  const res = await fetch(
    `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(fcm.projectId)}/messages:send`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: {
          token: message.token,
          notification: { title: message.title, body: message.body },
          data: message.data,
        },
      }),
      signal: AbortSignal.timeout(15_000),
    },
  );
  if (res.ok) return 'SENT';
  const body = (await res.json().catch(() => null)) as {
    error?: { details?: { errorCode?: string }[] };
  } | null;
  const errorCode = body?.error?.details?.find((d) => d.errorCode)?.errorCode;
  return fcmResult(res.status, errorCode);
}

/**
 * Push to one app install through Firebase Cloud Messaging (HTTP v1). Without FCM credentials:
 * written to the log in development and tests, REJECTED in production (not configured).
 * Tests spy on `push.send`. Network errors throw, so the worker retries.
 */
export const push = {
  async send(message: PushMessage): Promise<PushResult> {
    if (env.fcm) return sendFcm(env.fcm, message);
    if (env.isProduction) return 'REJECTED';
    logger.info({ title: message.title, data: message.data }, 'Push (development log transport)');
    return Promise.resolve('SENT');
  },
};
