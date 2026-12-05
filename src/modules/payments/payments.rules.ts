import type { CalendarDate } from '../../utils/dates.js';

// Pure payment rules. No database access, so they are unit-tested directly.

export const PAYMENT_STATUSES = ['UNPAID', 'PARTIALLY_PAID', 'PAID', 'CANCELLED'] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

/** How far back a payment may be dated when entered late. */
export const PAYMENT_BACKDATE_DAYS = 30;

export interface SaleMoney {
  totalPaise: number;
  amountPaidPaise: number;
  cancelled: boolean;
}

/** A cancelled sale owes nothing; what was paid may be refunded. */
export function amountDue(sale: SaleMoney): number {
  return sale.cancelled ? 0 : sale.totalPaise - sale.amountPaidPaise;
}

export function paymentStatus(sale: SaleMoney): PaymentStatus {
  if (sale.cancelled) return 'CANCELLED';
  if (sale.amountPaidPaise >= sale.totalPaise) return 'PAID';
  return sale.amountPaidPaise === 0 ? 'UNPAID' : 'PARTIALLY_PAID';
}

/** Indian financial year (April to March) of a date, e.g. 2027-03-31 → "2026-27". */
export function financialYear(date: CalendarDate): string {
  const year = Number(date.slice(0, 4));
  const start = Number(date.slice(5, 7)) >= 4 ? year : year - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}

/** As printed: payments "IT/2026-27/000123", refunds "IT/RF/2026-27/000004". */
export function formatReceiptNo(
  prefix: string,
  kind: 'PAYMENT' | 'REFUND',
  year: string,
  number: number,
): string {
  const series = kind === 'REFUND' ? `${prefix}/RF` : prefix;
  return `${series}/${year}/${String(number).padStart(6, '0')}`;
}
