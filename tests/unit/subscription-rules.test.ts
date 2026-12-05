import { describe, expect, it } from 'vitest';
import {
  freezeUsage,
  pickCurrent,
  rangesOverlap,
  subscriptionStatus,
} from '../../src/modules/subscriptions/subscriptions.rules.js';

const sub = (extra: Partial<Parameters<typeof subscriptionStatus>[0]> = {}) => ({
  startDate: '2026-03-01',
  endDate: '2026-03-31',
  cancelled: false,
  freezes: [],
  ...extra,
});

describe('subscriptionStatus', () => {
  it('follows the dates, inclusive at both ends', () => {
    expect(subscriptionStatus(sub(), '2026-02-28')).toBe('UPCOMING');
    expect(subscriptionStatus(sub(), '2026-03-01')).toBe('ACTIVE');
    expect(subscriptionStatus(sub(), '2026-03-31')).toBe('ACTIVE');
    expect(subscriptionStatus(sub(), '2026-04-01')).toBe('EXPIRED');
  });

  it('is FROZEN during a freeze and CANCELLED whatever the dates', () => {
    const frozen = sub({ freezes: [{ startDate: '2026-03-10', endDate: '2026-03-12' }] });
    expect(subscriptionStatus(frozen, '2026-03-09')).toBe('ACTIVE');
    expect(subscriptionStatus(frozen, '2026-03-12')).toBe('FROZEN');
    expect(subscriptionStatus(frozen, '2026-03-13')).toBe('ACTIVE');
    expect(subscriptionStatus(sub({ cancelled: true }), '2026-03-10')).toBe('CANCELLED');
  });
});

describe('date ranges and freezes', () => {
  it('treats ranges as inclusive', () => {
    const a = { startDate: '2026-03-01', endDate: '2026-03-31' };
    expect(rangesOverlap(a, { startDate: '2026-03-31', endDate: '2026-04-30' })).toBe(true);
    expect(rangesOverlap(a, { startDate: '2026-04-01', endDate: '2026-04-30' })).toBe(false);
    expect(rangesOverlap(a, { startDate: '2026-02-01', endDate: '2026-02-28' })).toBe(false);
  });

  it('counts freeze days inclusively', () => {
    expect(
      freezeUsage([
        { startDate: '2026-03-10', endDate: '2026-03-10' },
        { startDate: '2026-03-20', endDate: '2026-03-24' },
      ]),
    ).toEqual({ daysUsed: 6, countUsed: 2 });
  });
});

describe('pickCurrent', () => {
  const entry = (
    status: Parameters<typeof pickCurrent>[0][number]['status'],
    startDate: string,
  ) => ({
    sub: `${status}-${startDate}`,
    status,
    startDate,
  });

  it('prefers the running subscription, then the next upcoming one', () => {
    expect(
      pickCurrent([entry('UPCOMING', '2026-04-01'), entry('ACTIVE', '2026-03-01')], true),
    ).toEqual({
      status: 'ACTIVE',
      sub: 'ACTIVE-2026-03-01',
    });
    expect(
      pickCurrent([entry('UPCOMING', '2026-06-01'), entry('UPCOMING', '2026-04-01')], false),
    ).toEqual({ status: 'UPCOMING', sub: 'UPCOMING-2026-04-01' });
    expect(pickCurrent([entry('FROZEN', '2026-03-01')], true).status).toBe('FROZEN');
  });

  it('tells EXPIRED (had plans) from NONE (never had one)', () => {
    expect(pickCurrent([entry('EXPIRED', '2026-01-01')], true)).toEqual({
      status: 'EXPIRED',
      sub: null,
    });
    expect(pickCurrent([], true)).toEqual({ status: 'EXPIRED', sub: null });
    expect(pickCurrent([], false)).toEqual({ status: 'NONE', sub: null });
  });
});
