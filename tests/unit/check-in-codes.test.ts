import { describe, expect, it } from 'vitest';
import {
  createCheckInCodes,
  MAX_AGE_SECONDS,
  WINDOW_SECONDS,
} from '../../src/modules/attendance/check-in-codes.js';

const GYM = '0193a0b0-0000-7000-8000-000000000001';
const BRANCH = '0193a0b0-0000-7000-8000-000000000002';
const codes = createCheckInCodes('s'.repeat(32));
const at = (seconds: number) => new Date(Date.UTC(2026, 2, 20, 6, 0, 0) + seconds * 1000);

describe('check-in codes', () => {
  it('verifies a fresh code and returns the gym and branch it was issued for', () => {
    const issued = codes.issue(GYM, BRANCH, at(0));
    expect(codes.verify(issued.code, at(1))).toEqual({ gymId: GYM, branchId: BRANCH });
    expect(issued.refreshAt.getTime() - at(0).getTime()).toBeLessThanOrEqual(WINDOW_SECONDS * 1000);
  });

  it('expires after at most two windows', () => {
    const issued = codes.issue(GYM, BRANCH, at(0));
    expect(codes.verify(issued.code, at(WINDOW_SECONDS))).not.toBeNull();
    expect(codes.verify(issued.code, at(MAX_AGE_SECONDS))).toBeNull();
    expect(codes.verify(issued.code, new Date(issued.expiresAt.getTime() + 1))).toBeNull();
    expect(codes.verify(issued.code, issued.expiresAt)).not.toBeNull();
  });

  it('rejects codes from the future (clock games)', () => {
    const issued = codes.issue(GYM, BRANCH, at(WINDOW_SECONDS * 3));
    expect(codes.verify(issued.code, at(0))).toBeNull();
  });

  it('cannot be edited to name another gym or branch, or forged with another secret', () => {
    const { code } = codes.issue(GYM, BRANCH, at(0));
    const other = '0193a0b0-0000-7000-8000-000000000099';
    expect(codes.verify(code.replace(GYM, other), at(1))).toBeNull();
    expect(codes.verify(code.replace(BRANCH, other), at(1))).toBeNull();
    const forged = createCheckInCodes('x'.repeat(32)).issue(GYM, BRANCH, at(0)).code;
    expect(codes.verify(forged, at(1))).toBeNull();
  });

  it('rejects malformed input', () => {
    for (const bad of ['', 'GC1', 'GC1.a.b.c.d', `${codes.issue(GYM, BRANCH, at(0)).code}x`]) {
      expect(codes.verify(bad, at(1))).toBeNull();
    }
  });
});
