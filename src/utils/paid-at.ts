import { ValidationError } from './errors.js';

/** Clock differences between a desk and the server that a "now" entry may have. */
const FUTURE_TOLERANCE_MS = 5 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * When money changed hands, for payments and expenses: `paidAt` from the body (now when absent),
 * at most `backdateDays` back and never in the future. 400 on the `paidAt` field otherwise.
 */
export function resolvePaidAt(
  paidAt: string | undefined,
  backdateDays: number,
  now: Date = new Date(),
): Date {
  if (paidAt === undefined) return now;
  const at = new Date(paidAt);
  const problem =
    at.getTime() > now.getTime() + FUTURE_TOLERANCE_MS
      ? 'must not be in the future'
      : at.getTime() < now.getTime() - backdateDays * DAY_MS
        ? `must be within the last ${backdateDays} days`
        : null;
  if (problem) throw new ValidationError([{ location: 'body', path: 'paidAt', message: problem }]);
  return at;
}
