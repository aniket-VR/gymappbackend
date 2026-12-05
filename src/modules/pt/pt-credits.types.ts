import { dateString, todayIn } from '../../utils/dates.js';
import { splitInclusiveGst } from '../../utils/money.js';
import { paginationMetaSchema } from '../../utils/pagination.js';
import { z } from '../../utils/zod.js';
import { saleBalance, saleBalanceFields } from '../payments/sale-balance.js';
import type { DateRange } from '../subscriptions/subscriptions.rules.js';
import type { CreditWithDetails } from './pt-credits.repository.js';
import { creditStatus, PT_CREDIT_STATUSES } from './pt.rules.js';

export const ptCreditStatusSchema = z.enum(PT_CREDIT_STATUSES).openapi('PtCreditStatus');

const trainerRefSchema = z
  .object({ staffId: z.uuid(), fullName: z.string() })
  .openapi('TrainerRef');

const ptSessionSchema = z
  .object({
    id: z.uuid(),
    sessionDate: z.iso.date(),
    trainer: trainerRefSchema.openapi({ description: 'Who delivered it.' }),
    notes: z.string().nullable(),
    voided: z.boolean(),
    voidedAt: z.iso.datetime().nullable(),
    voidReason: z.string().nullable(),
    createdAt: z.iso.datetime(),
  })
  .openapi('PtSession');

/** What trainers see: sessions and dates, no prices or discounts. */
export const ptCreditCoreSchema = z
  .object({
    id: z.uuid(),
    memberId: z.uuid(),
    source: z.enum(['PACKAGE', 'PLAN']).openapi({
      description: 'PACKAGE: bought as a PT package. PLAN: included in a membership plan.',
    }),
    name: z.string(),
    trainer: trainerRefSchema,
    branchId: z.uuid(),
    status: ptCreditStatusSchema,
    sessionsTotal: z.number().int(),
    sessionsUsed: z.number().int(),
    sessionsLeft: z.number().int(),
    startDate: z.iso.date(),
    endDate: z.iso.date().openapi({ description: 'Last day sessions can be used.' }),
    sessions: z.array(ptSessionSchema),
  })
  .openapi('PtCreditForTrainer');

export const ptCreditSchema = ptCreditCoreSchema
  .extend({
    packageId: z.uuid().nullable(),
    subscriptionId: z.uuid().nullable(),
    pricePaise: z.number().int(),
    discountPaise: z.number().int(),
    discountReason: z.string().nullable(),
    totalPaise: z.number().int(),
    ...saleBalanceFields,
    gstRateBps: z.number().int(),
    taxBreakdown: z.object({ basePaise: z.number().int(), gstPaise: z.number().int() }),
    soldById: z.uuid().nullable(),
    cancelledAt: z.iso.datetime().nullable(),
    cancelReason: z.string().nullable(),
    createdAt: z.iso.datetime(),
  })
  .openapi('PtCredit');

export type PtCreditCoreData = z.infer<typeof ptCreditCoreSchema>;
export type PtCreditData = z.infer<typeof ptCreditSchema>;

/** The dates and state that govern a credit: its own (PACKAGE) or its subscription's (PLAN). */
type CreditDateFields = Pick<
  CreditWithDetails,
  'startDate' | 'endDate' | 'createdAt' | 'cancelledAt'
> & {
  subscription: {
    startDate: Date;
    endDate: Date;
    cancelledAt: Date | null;
    freezes: { startDate: Date; endDate: Date }[];
  } | null;
};

export function creditDates(credit: CreditDateFields): DateRange & {
  cancelled: boolean;
  frozen: DateRange[];
} {
  const ranges = (rows: { startDate: Date; endDate: Date }[]) =>
    rows.map((r) => ({ startDate: dateString(r.startDate), endDate: dateString(r.endDate) }));
  const sub = credit.subscription;
  if (sub) {
    return {
      startDate: dateString(sub.startDate),
      endDate: dateString(sub.endDate),
      cancelled: credit.cancelledAt !== null || sub.cancelledAt !== null,
      frozen: ranges(sub.freezes),
    };
  }
  // PACKAGE credits always have dates (CHECK constraint).
  return {
    startDate: dateString(credit.startDate ?? credit.createdAt),
    endDate: dateString(credit.endDate ?? credit.createdAt),
    cancelled: credit.cancelledAt !== null,
    frozen: [],
  };
}

export function toPtCreditCoreData(credit: CreditWithDetails): PtCreditCoreData {
  const dates = creditDates(credit);
  return {
    id: credit.id,
    memberId: credit.memberId,
    source: credit.source,
    name: credit.name,
    trainer: { staffId: credit.trainer.id, fullName: credit.trainer.user.fullName },
    branchId: credit.branchId,
    status: creditStatus(
      { ...dates, sessionsTotal: credit.sessionsTotal, sessionsUsed: credit.sessionsUsed },
      todayIn(credit.branch.timezone),
    ),
    sessionsTotal: credit.sessionsTotal,
    sessionsUsed: credit.sessionsUsed,
    sessionsLeft: credit.sessionsTotal - credit.sessionsUsed,
    startDate: dates.startDate,
    endDate: dates.endDate,
    sessions: credit.sessions.map((s) => ({
      id: s.id,
      sessionDate: dateString(s.sessionDate),
      trainer: { staffId: s.trainer.id, fullName: s.trainer.user.fullName },
      notes: s.notes,
      voided: s.voidedAt !== null,
      voidedAt: s.voidedAt?.toISOString() ?? null,
      voidReason: s.voidReason,
      createdAt: s.createdAt.toISOString(),
    })),
  };
}

export function toPtCreditData(credit: CreditWithDetails): PtCreditData {
  return {
    ...toPtCreditCoreData(credit),
    packageId: credit.packageId,
    subscriptionId: credit.subscriptionId,
    pricePaise: credit.pricePaise,
    discountPaise: credit.discountPaise,
    discountReason: credit.discountReason,
    totalPaise: credit.totalPaise,
    ...saleBalance({
      totalPaise: credit.totalPaise,
      amountPaidPaise: credit.amountPaidPaise,
      cancelled: creditDates(credit).cancelled,
    }),
    gstRateBps: credit.gstRateBps,
    taxBreakdown: splitInclusiveGst(credit.totalPaise, credit.gstRateBps),
    soldById: credit.soldById,
    cancelledAt: credit.cancelledAt?.toISOString() ?? null,
    cancelReason: credit.cancelReason,
    createdAt: credit.createdAt.toISOString(),
  };
}

export const ptCreditResponseSchema = z
  .object({ data: ptCreditSchema })
  .openapi('PtCreditResponse');
export const ptCreditListResponseSchema = z
  .object({ data: z.array(ptCreditSchema), meta: paginationMetaSchema })
  .openapi('PtCreditListResponse');

export const loggedSessionResponseSchema = z
  .object({ data: ptCreditCoreSchema })
  .openapi('LoggedPtSessionResponse', {
    description: 'The credit after logging, as its trainer sees it (newest session first).',
  });
