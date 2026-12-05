import { describe, expect, it } from 'vitest';
import {
  type CheckInSubscription,
  checkInDecision,
  isOverridable,
} from '../../src/modules/attendance/attendance.rules.js';

const BRANCH = 'branch-a';
const sub = (overrides: Partial<CheckInSubscription> = {}): CheckInSubscription => ({
  id: 'sub-1',
  status: 'ACTIVE',
  allowedBranchIds: [],
  sessionLimit: null,
  sessionsUsed: 0,
  ...overrides,
});
const decide = (
  subscriptions: CheckInSubscription[],
  extra: { memberArchived?: boolean; hasEndedSubscription?: boolean; branchId?: string } = {},
) =>
  checkInDecision({
    memberArchived: false,
    hasEndedSubscription: false,
    branchId: BRANCH,
    subscriptions,
    ...extra,
  });

describe('checkInDecision', () => {
  it('lets in a member with a running subscription, counted against it', () => {
    expect(decide([sub()])).toEqual({ allowed: true, subscriptionId: 'sub-1' });
  });

  it('picks the running subscription over a queued renewal', () => {
    expect(decide([sub({ id: 'next', status: 'UPCOMING' }), sub({ id: 'now' })])).toEqual({
      allowed: true,
      subscriptionId: 'now',
    });
  });

  it('refuses archived members first, and that cannot be overridden', () => {
    expect(decide([sub()], { memberArchived: true })).toMatchObject({
      allowed: false,
      reason: 'MEMBER_ARCHIVED',
    });
    expect(isOverridable('MEMBER_ARCHIVED')).toBe(false);
    expect(isOverridable('MEMBERSHIP_EXPIRED')).toBe(true);
  });

  it('tells no membership, upcoming and expired apart', () => {
    expect(decide([])).toMatchObject({ reason: 'NO_MEMBERSHIP', subscriptionId: null });
    expect(decide([], { hasEndedSubscription: true })).toMatchObject({
      reason: 'MEMBERSHIP_EXPIRED',
    });
    expect(decide([sub({ status: 'UPCOMING' })], { hasEndedSubscription: true })).toMatchObject({
      reason: 'MEMBERSHIP_UPCOMING',
      subscriptionId: null,
    });
  });

  it('refuses frozen days, with the subscription an override would count against', () => {
    expect(decide([sub({ status: 'FROZEN' })])).toEqual({
      allowed: false,
      reason: 'MEMBERSHIP_FROZEN',
      subscriptionId: 'sub-1',
    });
  });

  it("enforces the plan's branch limit (empty = every branch)", () => {
    expect(decide([sub({ allowedBranchIds: ['branch-b'] })])).toMatchObject({
      reason: 'BRANCH_NOT_INCLUDED',
    });
    expect(decide([sub({ allowedBranchIds: ['branch-b', BRANCH] })]).allowed).toBe(true);
  });

  it('enforces the session limit', () => {
    expect(decide([sub({ sessionLimit: 12, sessionsUsed: 11 })]).allowed).toBe(true);
    expect(decide([sub({ sessionLimit: 12, sessionsUsed: 12 })])).toMatchObject({
      reason: 'SESSION_LIMIT_REACHED',
      subscriptionId: 'sub-1',
    });
  });
});
