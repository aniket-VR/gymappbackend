import { describe, expect, it } from 'vitest';
import {
  employedDuring,
  monthEnd,
  monthOf,
  monthStart,
  payoutStatus,
} from '../../src/modules/expenses/expenses.rules.js';
import { resolvePaidAt } from '../../src/utils/paid-at.js';

describe('pay months', () => {
  it('finds the month of a date and its first and last days', () => {
    expect(monthOf('2026-11-30')).toBe('2026-11');
    expect(monthStart('2026-11')).toBe('2026-11-01');
    expect(monthEnd('2026-11')).toBe('2026-11-30');
    expect(monthEnd('2026-12')).toBe('2026-12-31');
    expect(monthEnd('2028-02')).toBe('2028-02-29');
    expect(monthEnd('2027-02')).toBe('2027-02-28');
  });

  it('counts anyone employed for any part of the month', () => {
    expect(employedDuring('2026-11', null, null)).toBe(true);
    expect(employedDuring('2026-11', '2026-11-30', null)).toBe(true);
    expect(employedDuring('2026-11', '2026-12-01', null)).toBe(false);
    expect(employedDuring('2026-11', '2026-01-01', '2026-11-01')).toBe(true);
    expect(employedDuring('2026-11', '2026-01-01', '2026-10-31')).toBe(false);
  });
});

describe('payoutStatus', () => {
  it('compares payouts with what was earned', () => {
    expect(payoutStatus(0, 0)).toBe('NOT_DUE');
    expect(payoutStatus(0, 1)).toBe('OVERPAID');
    expect(payoutStatus(100, 0)).toBe('UNPAID');
    expect(payoutStatus(100, 1)).toBe('PARTIALLY_PAID');
    expect(payoutStatus(100, 99)).toBe('PARTIALLY_PAID');
    expect(payoutStatus(100, 100)).toBe('PAID');
    expect(payoutStatus(100, 101)).toBe('OVERPAID');
  });
});

describe('resolvePaidAt', () => {
  const now = new Date('2026-12-06T10:00:00Z');
  const DAY = 24 * 60 * 60 * 1000;

  it('defaults to now and accepts small clock skew and the backdate window', () => {
    expect(resolvePaidAt(undefined, 30, now)).toBe(now);
    const skew = new Date(now.getTime() + 4 * 60 * 1000).toISOString();
    expect(resolvePaidAt(skew, 30, now).toISOString()).toBe(skew);
    const edge = new Date(now.getTime() - 30 * DAY).toISOString();
    expect(resolvePaidAt(edge, 30, now).toISOString()).toBe(edge);
  });

  it('refuses the future and anything older than the window', () => {
    const future = new Date(now.getTime() + 6 * 60 * 1000).toISOString();
    expect(() => resolvePaidAt(future, 30, now)).toThrow();
    const old = new Date(now.getTime() - 30 * DAY - 1).toISOString();
    expect(() => resolvePaidAt(old, 30, now)).toThrow();
    expect(() => resolvePaidAt(old, 31, now)).not.toThrow();
  });
});
