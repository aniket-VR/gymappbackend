import { describe, expect, it } from 'vitest';
import {
  amountDue,
  financialYear,
  formatReceiptNo,
  paymentStatus,
} from '../../src/modules/payments/payments.rules.js';
import { gstinCheckCharacter, isValidGstin } from '../../src/utils/gstin.js';

describe('financialYear (India, April to March)', () => {
  it.each([
    ['2026-04-01', '2026-27'],
    ['2027-03-31', '2026-27'],
    ['2026-03-31', '2025-26'],
    ['2099-12-31', '2099-00'],
  ])('%s is in %s', (date, year) => {
    expect(financialYear(date)).toBe(year);
  });
});

describe('formatReceiptNo', () => {
  it('pads the number and marks refunds as their own series', () => {
    expect(formatReceiptNo('IT', 'PAYMENT', '2026-27', 123)).toBe('IT/2026-27/000123');
    expect(formatReceiptNo('IT', 'REFUND', '2026-27', 4)).toBe('IT/RF/2026-27/000004');
  });
});

describe('payment status and amount due', () => {
  const sale = (amountPaidPaise: number, cancelled = false) => ({
    totalPaise: 1000,
    amountPaidPaise,
    cancelled,
  });
  it('moves from unpaid to partially paid to paid', () => {
    expect([0, 400, 1000].map((p) => paymentStatus(sale(p)))).toEqual([
      'UNPAID',
      'PARTIALLY_PAID',
      'PAID',
    ]);
    expect(amountDue(sale(400))).toBe(600);
  });
  it('treats free sales as paid and cancelled sales as owing nothing', () => {
    expect(paymentStatus({ totalPaise: 0, amountPaidPaise: 0, cancelled: false })).toBe('PAID');
    expect(paymentStatus(sale(400, true))).toBe('CANCELLED');
    expect(amountDue(sale(400, true))).toBe(0);
  });
});

describe('GSTIN', () => {
  it('accepts valid GSTINs and computes their check character', () => {
    expect(isValidGstin('27AAPFU0939F1ZV')).toBe(true);
    expect(gstinCheckCharacter('27AAPFU0939F1Z')).toBe('V');
  });
  it('rejects a wrong check character, bad format or lowercase', () => {
    for (const bad of [
      '27AAPFU0939F1ZA',
      '27AAPFU0939F1Z',
      '27aapfu0939f1zv',
      'X7AAPFU0939F1ZV',
      '',
    ]) {
      expect(isValidGstin(bad)).toBe(false);
    }
  });
});
