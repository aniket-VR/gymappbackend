import { createHmac, timingSafeEqual } from 'node:crypto';
import { env } from '../../config/env.js';

/**
 * Rotating QR codes for member self check-in.
 *
 * A branch's screen shows a code that changes every WINDOW_SECONDS. The member app scans it and
 * sends it back; the server accepts it for the current and the previous window only (at most
 * MAX_AGE_SECONDS), so a photo of the screen soon stops working. The code is an HMAC by a
 * server-only secret over the gym, the branch and the window: it cannot be forged or edited to
 * name another gym or branch, so the gym it names can be trusted.
 */
export const WINDOW_SECONDS = 30;
export const MAX_AGE_SECONDS = WINDOW_SECONDS * 2;

const PREFIX = 'GC1';
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const CODE = new RegExp(`^${PREFIX}\\.(${UUID})\\.(${UUID})\\.(\\d{1,12})\\.([A-Za-z0-9_-]{22})$`);

export interface IssuedCode {
  code: string;
  /** Last moment the code is accepted. */
  expiresAt: Date;
  /** When the screen should fetch the next code. */
  refreshAt: Date;
}

export interface CheckInCodes {
  issue(gymId: string, branchId: string, now?: Date): IssuedCode;
  /** The gym and branch the code was issued for, or null if forged, malformed or expired. */
  verify(code: string, now?: Date): { gymId: string; branchId: string } | null;
}

export function createCheckInCodes(secret: string): CheckInCodes {
  const windowOf = (now: Date) => Math.floor(now.getTime() / 1000 / WINDOW_SECONDS);
  // 128 bits of the HMAC-SHA256, base64url (22 characters).
  const sign = (gymId: string, branchId: string, window: number) =>
    createHmac('sha256', secret)
      .update(`check-in:v1:${gymId}:${branchId}:${window}`)
      .digest()
      .subarray(0, 16)
      .toString('base64url');

  return {
    issue(gymId, branchId, now = new Date()) {
      const window = windowOf(now);
      const windowEnd = (window + 1) * WINDOW_SECONDS * 1000;
      return {
        code: `${PREFIX}.${gymId}.${branchId}.${window}.${sign(gymId, branchId, window)}`,
        refreshAt: new Date(windowEnd),
        expiresAt: new Date(windowEnd + WINDOW_SECONDS * 1000 - 1),
      };
    },

    verify(code, now = new Date()) {
      const match = CODE.exec(code);
      if (!match) return null;
      const [, gymId, branchId, windowText, signature] = match as unknown as [
        string,
        string,
        string,
        string,
        string,
      ];
      const window = Number(windowText);
      const current = windowOf(now);
      if (window !== current && window !== current - 1) return null;
      const expected = Buffer.from(sign(gymId, branchId, window));
      const given = Buffer.from(signature);
      if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
      return { gymId, branchId };
    },
  };
}

export const checkInCodes: CheckInCodes = createCheckInCodes(env.CHECK_IN_CODE_SECRET);
