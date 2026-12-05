import bcrypt from 'bcrypt';
import { env } from '../config/env.js';

/**
 * bcrypt only uses the first 72 BYTES of a password and silently ignores the rest, so two
 * different long passwords could hash identically. Validation rejects anything longer.
 */
export const PASSWORD_MAX_BYTES = 72;
export const PASSWORD_MIN_LENGTH = 8;

export function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, env.BCRYPT_ROUNDS);
}

export function verifyPassword(plain: string, hash: string): Promise<boolean> {
  return bcrypt.compare(plain, hash);
}

// A real hash of a random value, started when the process boots. Comparing against it when a
// login email does not exist makes "unknown email" take as long as "wrong password", so response
// time does not reveal which emails are registered. (Computing it lazily would make the very
// first unknown-email login measurably slower.)
const dummyHash: Promise<string> = hashPassword(crypto.randomUUID());

export async function burnPasswordCheck(plain: string): Promise<void> {
  await bcrypt.compare(plain, await dummyHash);
}
