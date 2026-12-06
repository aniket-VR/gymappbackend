import { describe, expect, it } from 'vitest';
import {
  accessState,
  billingAlert,
  type Coverage,
  exceedsLimit,
  limitsExceeded,
  nextPeriodStart,
  periodEnd,
  priceFor,
  renewalDue,
  trialEndOn,
} from '../../src/modules/billing/billing.rules.js';

const trial = (start: string, end: string): Coverage => ({
  planId: 'trial-plan',
  start,
  end,
  paidAt: null,
  invoiceId: null,
});
const paid = (planId: string, start: string, end: string, paidAt: string): Coverage => ({
  planId,
  start,
  end,
  paidAt: new Date(paidAt),
  invoiceId: `inv-${planId}-${start}`,
});

describe('access state', () => {
  const t = trial('2026-12-01', '2026-12-14');

  it('is TRIAL inside the trial, with grace counted from its last day', () => {
    expect(accessState([t], 7, '2026-12-14', 'trial-plan')).toMatchObject({
      status: 'TRIAL',
      planId: 'trial-plan',
      accessEndsOn: '2026-12-14',
      graceEndsOn: '2026-12-21',
    });
  });

  it('goes GRACE the day after access ends and READ_ONLY after the grace days', () => {
    expect(accessState([t], 7, '2026-12-15', 'x').status).toBe('GRACE');
    expect(accessState([t], 7, '2026-12-21', 'x').status).toBe('GRACE');
    expect(accessState([t], 7, '2026-12-22', 'x')).toMatchObject({
      status: 'READ_ONLY',
      planId: 'trial-plan',
      accessEndsOn: '2026-12-14',
    });
    // No grace at all.
    expect(accessState([t], 0, '2026-12-15', 'x').status).toBe('READ_ONLY');
  });

  it('lets a paid period win over the trial, and joins back-to-back periods', () => {
    const jan = paid('starter', '2026-12-10', '2027-01-09', '2026-12-09T10:00:00Z');
    const feb = paid('starter', '2027-01-10', '2027-02-09', '2027-01-05T10:00:00Z');
    expect(accessState([t, jan, feb], 7, '2026-12-12', 'x')).toMatchObject({
      status: 'ACTIVE',
      planId: 'starter',
      accessEndsOn: '2027-02-09',
      graceEndsOn: '2027-02-16',
    });
    // A gap breaks the chain.
    const later = paid('starter', '2027-01-12', '2027-02-11', '2027-01-05T10:00:00Z');
    expect(accessState([t, jan, later], 7, '2026-12-12', 'x').accessEndsOn).toBe('2027-01-09');
    expect(accessState([t, jan, later], 7, '2027-01-10', 'x').status).toBe('GRACE');
    expect(accessState([t, jan, later], 7, '2027-01-12', 'x').status).toBe('ACTIVE');
  });

  it('applies the most recently paid of overlapping periods (an upgrade)', () => {
    const basic = paid('starter', '2027-01-01', '2027-01-31', '2026-12-30T10:00:00Z');
    const upgrade = paid('pro', '2027-01-15', '2027-02-14', '2027-01-15T10:00:00Z');
    expect(accessState([basic, upgrade], 7, '2027-01-14', 'x').planId).toBe('starter');
    expect(accessState([basic, upgrade], 7, '2027-01-20', 'x')).toMatchObject({
      planId: 'pro',
      accessEndsOn: '2027-02-14',
    });
    // Order of input does not matter.
    expect(accessState([upgrade, basic], 7, '2027-01-20', 'x').planId).toBe('pro');
  });

  it('keeps the last tier during grace and read-only', () => {
    const jan = paid('growth', '2027-01-01', '2027-01-31', '2026-12-30T10:00:00Z');
    expect(accessState([t, jan], 3, '2027-02-02', 'x')).toMatchObject({
      status: 'GRACE',
      planId: 'growth',
    });
    expect(accessState([t, jan], 3, '2027-02-04', 'x')).toMatchObject({
      status: 'READ_ONLY',
      planId: 'growth',
      graceEndsOn: '2027-02-03',
    });
  });

  it('is READ_ONLY with the fallback tier when nothing has started yet', () => {
    const future = paid('pro', '2027-03-01', '2027-03-31', '2027-02-01T10:00:00Z');
    expect(accessState([future], 7, '2027-02-10', 'fallback')).toMatchObject({
      status: 'READ_ONLY',
      planId: 'fallback',
      coverage: null,
      accessEndsOn: null,
    });
    // A zero-day trial (ends the day before it starts) gives no access, only the grace period.
    expect(accessState([trial('2027-02-10', '2027-02-09')], 7, '2027-02-10', 'f')).toMatchObject({
      status: 'GRACE',
      accessEndsOn: '2027-02-09',
    });
    expect(accessState([trial('2027-02-10', '2027-02-09')], 0, '2027-02-10', 'f').status).toBe(
      'READ_ONLY',
    );
  });
});

describe('invoice periods and prices', () => {
  it('bills calendar months and years, never losing days to short months', () => {
    expect(periodEnd('2027-01-15', 'MONTHLY')).toBe('2027-02-14');
    expect(periodEnd('2027-01-31', 'MONTHLY')).toBe('2027-02-28');
    expect(periodEnd('2027-04-01', 'YEARLY')).toBe('2028-03-31');
  });

  it('starts the next period right after access, or today once read-only', () => {
    const active = {
      status: 'ACTIVE' as const,
      accessEndsOn: '2027-01-31',
      graceEndsOn: '2027-02-07',
    };
    expect(nextPeriodStart(active, '2027-01-25')).toBe('2027-02-01');
    expect(nextPeriodStart({ ...active, status: 'GRACE' }, '2027-02-03')).toBe('2027-02-01');
    expect(nextPeriodStart({ ...active, status: 'READ_ONLY' }, '2027-03-01')).toBe('2027-03-01');
  });

  it('counts trial days inclusively', () => {
    expect(trialEndOn('2026-12-06', 14)).toBe('2026-12-19');
    expect(trialEndOn('2026-12-06', 1)).toBe('2026-12-06');
    expect(trialEndOn('2026-12-06', 0)).toBe('2026-12-05');
  });

  it('prices only the cycles a tier is sold on', () => {
    expect(priceFor({ monthlyPricePaise: 999_00, yearlyPricePaise: null }, 'MONTHLY')).toBe(99900);
    expect(priceFor({ monthlyPricePaise: 999_00, yearlyPricePaise: null }, 'YEARLY')).toBeNull();
  });
});

describe('limits', () => {
  it('treats null as unlimited and refuses the slot past the maximum', () => {
    expect(exceedsLimit(null, 1_000_000)).toBe(false);
    expect(exceedsLimit(3, 2)).toBe(false);
    expect(exceedsLimit(3, 3)).toBe(true);
  });

  it('lists the limits a smaller tier would break', () => {
    const tier = { maxBranches: 1, maxActiveMembers: 100, maxStaff: null };
    expect(limitsExceeded(tier, { branches: 2, activeMembers: 100, staff: 50 })).toEqual([
      { limit: 'branches', max: 1, current: 2 },
    ]);
  });
});

describe('alerts and renewals', () => {
  const state = (status: 'TRIAL' | 'ACTIVE' | 'GRACE' | 'READ_ONLY') => ({
    status,
    accessEndsOn: '2027-01-31',
    graceEndsOn: '2027-02-07',
  });

  it('reminds 7, 3 and 1 days before access ends, and only then', () => {
    expect(billingAlert(state('TRIAL'), '2027-01-24')).toMatchObject({
      kind: 'TRIAL_ENDING',
      daysLeft: 7,
      dedupeKey: 'billing:TRIAL_ENDING:2027-01-31:7',
    });
    expect(billingAlert(state('ACTIVE'), '2027-01-30')?.kind).toBe('ACCESS_ENDING');
    expect(billingAlert(state('ACTIVE'), '2027-01-29')).toBeNull();
    expect(billingAlert(state('ACTIVE'), '2027-01-31')).toBeNull();
  });

  it('announces grace, the last day before read-only, and read-only, once each', () => {
    expect(billingAlert(state('GRACE'), '2027-02-01')).toMatchObject({
      kind: 'GRACE_STARTED',
      daysLeft: 6,
    });
    expect(billingAlert(state('GRACE'), '2027-02-04')).toBeNull();
    expect(billingAlert(state('GRACE'), '2027-02-07')?.kind).toBe('READ_ONLY_TOMORROW');
    expect(billingAlert(state('READ_ONLY'), '2027-02-08')?.kind).toBe('READ_ONLY');
    expect(billingAlert(state('READ_ONLY'), '2027-02-09')).toBeNull();
    expect(billingAlert({ ...state('READ_ONLY'), accessEndsOn: null }, '2027-02-08')).toBeNull();
  });

  it('renews paid access within the notice days, never trials or read-only gyms', () => {
    expect(renewalDue(state('ACTIVE'), true, '2027-01-24', 7)).toBe(true);
    expect(renewalDue(state('ACTIVE'), true, '2027-01-23', 7)).toBe(false);
    expect(renewalDue(state('GRACE'), true, '2027-02-03', 7)).toBe(true);
    expect(renewalDue(state('TRIAL'), false, '2027-01-30', 7)).toBe(false);
    expect(renewalDue(state('GRACE'), false, '2027-02-03', 7)).toBe(false);
    expect(renewalDue(state('READ_ONLY'), true, '2027-02-10', 7)).toBe(false);
  });
});
