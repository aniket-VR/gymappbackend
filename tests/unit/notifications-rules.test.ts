import { describe, expect, it } from 'vitest';
import { fcmResult } from '../../src/integrations/push.js';
import {
  dayOfWeek,
  deliveryChannels,
  digestDue,
  duesPeriod,
  expiringEndDates,
  formatDate,
  formatRupees,
  localHourIn,
  MAX_DELIVERY_ATTEMPTS,
  reminderWindowOpen,
  retryDelayMs,
} from '../../src/modules/notifications/notifications.rules.js';
import * as templates from '../../src/modules/notifications/notifications.templates.js';

const all = { notifyEmail: true, notifyPush: true };
const none = { notifyEmail: false, notifyPush: false };

describe('deliveryChannels', () => {
  it('sends receipts on every channel, whatever the opt-outs', () => {
    expect(deliveryChannels('PAYMENT_RECEIPT', none)).toEqual(['EMAIL', 'PUSH']);
    expect(deliveryChannels('REFUND_RECEIPT', none)).toEqual(['EMAIL', 'PUSH']);
  });

  it('drops opted-out channels from reminders and activity', () => {
    expect(deliveryChannels('MEMBERSHIP_EXPIRING', all)).toEqual(['EMAIL', 'PUSH']);
    expect(
      deliveryChannels('MEMBERSHIP_EXPIRING', { notifyEmail: false, notifyPush: true }),
    ).toEqual(['PUSH']);
    expect(deliveryChannels('PAYMENT_DUE', none)).toEqual([]);
    expect(deliveryChannels('PT_SESSION_LOGGED', all)).toEqual(['PUSH']);
    expect(deliveryChannels('CHECK_IN', { notifyEmail: true, notifyPush: false })).toEqual([]);
    expect(deliveryChannels('STAFF_DIGEST', all)).toEqual(['EMAIL']);
  });
});

describe('timing', () => {
  it('backs off 1, 4, 16, 64 minutes, capped at 2 hours', () => {
    expect([1, 2, 3, 4].map(retryDelayMs)).toEqual([60_000, 240_000, 960_000, 3_840_000]);
    expect(retryDelayMs(9)).toBe(2 * 60 * 60 * 1000);
    expect(MAX_DELIVERY_ATTEMPTS).toBe(5);
  });

  it('reads the local hour in a time zone and opens the window at the reminder hour', () => {
    const at = new Date('2026-12-06T03:45:00Z');
    expect(localHourIn('Asia/Kolkata', at)).toBe(9);
    expect(localHourIn('UTC', at)).toBe(3);
    expect(localHourIn('Asia/Kolkata', new Date('2026-12-06T18:30:00Z'))).toBe(0);
    expect(reminderWindowOpen(8, 9)).toBe(false);
    expect(reminderWindowOpen(9, 9)).toBe(true);
    expect(reminderWindowOpen(23, 9)).toBe(true);
  });

  it('finds end dates to remind about, and dues periods', () => {
    expect(expiringEndDates('2026-12-30', [7, 1, 7])).toEqual(['2027-01-06', '2026-12-31']);
    expect(duesPeriod('2026-12-01', '2026-12-07', 7)).toBeNull();
    expect(duesPeriod('2026-12-01', '2026-12-08', 7)).toBe(1);
    expect(duesPeriod('2026-12-01', '2026-12-14', 7)).toBe(1);
    expect(duesPeriod('2026-12-01', '2026-12-15', 7)).toBe(2);
  });

  it('sends digests daily, or on Mondays', () => {
    expect(dayOfWeek('2026-12-07')).toBe(1); // a Monday
    expect(digestDue('WEEKLY', '2026-12-07')).toBe(true);
    expect(digestDue('WEEKLY', '2026-12-08')).toBe(false);
    expect(digestDue('DAILY', '2026-12-08')).toBe(true);
    expect(digestDue('OFF', '2026-12-07')).toBe(false);
  });
});

describe('formatting and templates', () => {
  it('writes rupees and dates the Indian way', () => {
    expect(formatRupees(15000000)).toBe('₹1,50,000.00');
    expect(formatRupees(150)).toBe('₹1.50');
    expect(formatDate('2026-12-06')).toBe('6 Dec 2026');
  });

  it('renders receipts with what is still due, and refunds', () => {
    const base = {
      gymId: 'g',
      gymName: 'Iron Temple',
      paymentId: 'p',
      receiptNo: 'IT/2026-27/000001',
      amountPaise: 40000,
      method: 'UPI',
      saleName: 'Gold',
      amountDuePaise: 60000,
    };
    const paid = templates.receipt({ ...base, kind: 'PAYMENT' });
    expect(paid).toEqual({
      type: 'PAYMENT_RECEIPT',
      title: 'Payment received by Iron Temple',
      body: '₹400.00 received by UPI for Gold. Receipt IT/2026-27/000001. Still due: ₹600.00.',
      data: { gymId: 'g', paymentId: 'p' },
    });
    const refund = templates.receipt({ ...base, kind: 'REFUND', amountDuePaise: 0 });
    expect(refund.type).toBe('REFUND_RECEIPT');
    expect(refund.body).not.toContain('Still due');
  });

  it('keeps titles within the column and says "tomorrow" for one day', () => {
    const long = templates.membershipExpiring({
      gymId: 'g',
      gymName: 'X'.repeat(200),
      subscriptionId: 's',
      planName: 'Gold',
      endDate: '2026-12-07',
      daysLeft: 1,
    });
    expect(long.title.length).toBeLessThanOrEqual(150);
    expect(
      templates.membershipExpiring({
        gymId: 'g',
        gymName: 'Iron Temple',
        subscriptionId: 's',
        planName: 'Gold',
        endDate: '2026-12-07',
        daysLeft: 1,
      }).title,
    ).toBe('Your Iron Temple membership ends tomorrow');
  });

  it('only offers the opt-out in emails that have one', () => {
    expect(templates.emailText({ type: 'PAYMENT_DUE', body: 'x' }, false)).toContain(
      'turn these emails off',
    );
    expect(templates.emailText({ type: 'PAYMENT_RECEIPT', body: 'x' }, true)).not.toContain('turn');
  });
});

describe('fcmResult', () => {
  it('forgets dead tokens, retries outages, rejects the rest', () => {
    expect(fcmResult(200, undefined)).toBe('SENT');
    expect(fcmResult(404, 'UNREGISTERED')).toBe('INVALID_TOKEN');
    expect(fcmResult(400, 'INVALID_ARGUMENT')).toBe('INVALID_TOKEN');
    expect(fcmResult(403, 'SENDER_ID_MISMATCH')).toBe('INVALID_TOKEN');
    expect(fcmResult(429, 'QUOTA_EXCEEDED')).toBe('RETRY');
    expect(fcmResult(503, 'UNAVAILABLE')).toBe('RETRY');
    expect(fcmResult(401, 'THIRD_PARTY_AUTH_ERROR')).toBe('REJECTED');
  });
});
