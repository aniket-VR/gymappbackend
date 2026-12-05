import { describe, expect, it } from 'vitest';
import {
  loginBodySchema,
  refreshTokenBodySchema,
  registerBodySchema,
} from '../../src/modules/auth/auth.validation.js';
import { updateMeBodySchema } from '../../src/modules/users/users.validation.js';
import { burnPasswordCheck, hashPassword, verifyPassword } from '../../src/utils/password.js';

const validRegistration = {
  email: '  Owner@Example.COM ',
  password: 'correct-horse-battery',
  fullName: ' Asha Patil ',
  clientType: 'mobile',
};

describe('registration validation', () => {
  it('normalises email and trims the name', () => {
    const parsed = registerBodySchema.parse(validRegistration);
    expect(parsed.email).toBe('owner@example.com');
    expect(parsed.fullName).toBe('Asha Patil');
  });

  it('rejects privilege fields a client might try to set', () => {
    for (const extra of [{ platformRole: 'SUPER_ADMIN' }, { status: 'ACTIVE' }, { gymId: 'x' }]) {
      expect(registerBodySchema.safeParse({ ...validRegistration, ...extra }).success).toBe(false);
    }
  });

  it('enforces the password length in BYTES (bcrypt ignores bytes after 72)', () => {
    // 'é' is 2 bytes in UTF-8: 36 characters = 72 bytes is allowed, 37 = 74 bytes is not.
    expect(
      registerBodySchema.safeParse({ ...validRegistration, password: 'é'.repeat(36) }).success,
    ).toBe(true);
    expect(
      registerBodySchema.safeParse({ ...validRegistration, password: 'é'.repeat(37) }).success,
    ).toBe(false);
    expect(registerBodySchema.safeParse({ ...validRegistration, password: 'short' }).success).toBe(
      false,
    );
    expect(
      registerBodySchema.safeParse({ ...validRegistration, password: ' '.repeat(10) }).success,
    ).toBe(false);
  });

  it('accepts only E.164 phone numbers', () => {
    const ok = (phone: string) =>
      registerBodySchema.safeParse({ ...validRegistration, phone }).success;
    expect(ok('+919876543210')).toBe(true);
    expect(ok('9876543210')).toBe(false);
    expect(ok('+0123456789')).toBe(false);
  });

  it('requires a known clientType', () => {
    const withoutClient: Partial<typeof validRegistration> = { ...validRegistration };
    delete withoutClient.clientType;
    expect(registerBodySchema.safeParse(withoutClient).success).toBe(false);
    expect(
      registerBodySchema.safeParse({ ...validRegistration, clientType: 'desktop' }).success,
    ).toBe(false);
  });
});

describe('other auth schemas', () => {
  it('login does not apply the password policy (existing passwords keep working)', () => {
    expect(
      loginBodySchema.safeParse({ email: 'a@b.co', password: 'x', clientType: 'web' }).success,
    ).toBe(true);
  });

  it('refresh accepts an empty body (web) and rejects malformed tokens', () => {
    expect(refreshTokenBodySchema.parse(undefined)).toEqual({});
    expect(refreshTokenBodySchema.safeParse({ refreshToken: 'not-a-token' }).success).toBe(false);
  });

  it('profile update rejects email and unknown fields, and needs at least one field', () => {
    expect(updateMeBodySchema.safeParse({ email: 'new@example.com' }).success).toBe(false);
    expect(updateMeBodySchema.safeParse({}).success).toBe(false);
    expect(updateMeBodySchema.safeParse({ phone: null }).success).toBe(true);
  });
});

describe('password hashing', () => {
  it('verifies the right password and rejects a wrong one', async () => {
    const hash = await hashPassword('correct-horse-battery');
    expect(hash).not.toContain('correct-horse-battery');
    await expect(verifyPassword('correct-horse-battery', hash)).resolves.toBe(true);
    await expect(verifyPassword('wrong-password', hash)).resolves.toBe(false);
  });

  it('burnPasswordCheck completes without throwing', async () => {
    await expect(burnPasswordCheck('anything')).resolves.toBeUndefined();
  });
});
