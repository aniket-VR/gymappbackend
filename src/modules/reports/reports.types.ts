import type { CsvColumn } from '../../utils/csv.js';
import { paginationMetaSchema } from '../../utils/pagination.js';
import { z } from '../../utils/zod.js';
import { REPORT_GROUPS } from './reports.rules.js';

const paise = (description?: string) =>
  z
    .number()
    .int()
    .openapi(description ? { description } : {});
const count = () => z.number().int();
const rate = (description: string) =>
  z
    .number()
    .nullable()
    .openapi({ description: `${description} 0-1, 4 decimals; null when undefined.` });

const period = z.string().openapi({
  example: '2026-11',
  description: 'Period key: YYYY-MM-DD (day, or the Monday of a week) or YYYY-MM (month).',
});

export const reportMetaSchema = z
  .object({
    from: z.iso.date(),
    to: z.iso.date(),
    groupBy: z.enum(REPORT_GROUPS).optional(),
    timezone: z.string().openapi({
      example: 'Asia/Kolkata',
      description:
        'Time zone defining "today" and default dates: the chosen branch, else your first branch.',
    }),
    today: z.iso.date(),
    branchIds: z
      .array(z.uuid())
      .nullable()
      .openapi({ description: 'Branches included; null = every branch of the gym.' }),
    generatedAt: z.iso.datetime(),
  })
  .openapi('ReportMeta');

export type ReportMeta = z.infer<typeof reportMetaSchema>;

const moneyFlow = z.object({
  collectedPaise: paise(),
  refundedPaise: paise(),
  netPaise: paise('Collected minus refunded.'),
});

// ----- Dashboard --------------------------------------------------------------------------------

export const dashboardSchema = z
  .object({
    collections: z.object({
      todayNetPaise: paise(),
      monthCollectedPaise: paise(),
      monthRefundedPaise: paise(),
      monthNetPaise: paise(),
    }),
    expenses: z.object({
      monthPaise: paise('Live expenses this month (payouts you may see).'),
    }),
    dues: z.object({ totalDuePaise: paise(), sales: count() }),
    members: z.object({
      running: count().openapi({
        description: 'Members with a running membership (frozen included).',
      }),
      frozen: count(),
      expiringSoon: count().openapi({
        description: 'Running memberships ending within 7 days with no renewal bought.',
      }),
      newThisMonth: count(),
    }),
    sales: z.object({ monthCount: count(), monthRevenuePaise: paise('Membership sales value.') }),
    attendance: z.object({ todayVisits: count(), monthVisits: count() }),
    pt: z.object({ monthSessions: count() }),
  })
  .openapi('DashboardReport');

export const dashboardResponseSchema = z
  .object({ data: dashboardSchema, meta: reportMetaSchema })
  .openapi('DashboardReportResponse');

export type DashboardData = z.infer<typeof dashboardSchema>;

// ----- Collections ------------------------------------------------------------------------------

export const collectionsPeriodSchema = moneyFlow.extend({
  period,
  payments: count(),
  refunds: count(),
});

export const collectionsSchema = z
  .object({
    periods: z.array(collectionsPeriodSchema),
    byMethod: z.array(moneyFlow.extend({ method: z.string() })),
    byBranch: z.array(moneyFlow.extend({ branchId: z.uuid(), name: z.string() })),
    bySale: z.object({ membership: moneyFlow, pt: moneyFlow }),
    totals: moneyFlow.extend({ payments: count(), refunds: count() }),
  })
  .openapi('CollectionsReport');

export const collectionsResponseSchema = z
  .object({ data: collectionsSchema, meta: reportMetaSchema })
  .openapi('CollectionsReportResponse');

export type CollectionsData = z.infer<typeof collectionsSchema>;
export type CollectionsPeriod = z.infer<typeof collectionsPeriodSchema>;

// ----- Profit and loss --------------------------------------------------------------------------

export const profitPeriodSchema = z.object({
  period,
  incomePaise: paise('Payments minus refunds.'),
  membershipIncomePaise: paise(),
  ptIncomePaise: paise(),
  expensesPaise: paise(),
  profitPaise: paise('Income minus expenses.'),
});

export const profitAndLossSchema = z
  .object({
    periods: z.array(profitPeriodSchema),
    expensesByCategory: z.array(
      z.object({
        categoryId: z.uuid(),
        name: z.string(),
        kind: z.enum(['GENERAL', 'SALARY', 'PT_COMMISSION']),
        expenses: count(),
        amountPaise: paise(),
      }),
    ),
    totals: z.object({
      incomePaise: paise(),
      membershipIncomePaise: paise(),
      ptIncomePaise: paise(),
      expensesPaise: paise(),
      generalExpensesPaise: paise(),
      salaryPaise: paise(),
      commissionPaise: paise(),
      profitPaise: paise(),
      marginRate: rate('Profit / income.'),
    }),
    payoutsIncluded: z.enum(['ALL', 'BELOW_YOUR_ROLE']).openapi({
      description:
        'BELOW_YOUR_ROLE: salary and commission payouts to managers and owners are left out ' +
        '(managers never see them), so profit is overstated by that amount.',
    }),
  })
  .openapi('ProfitAndLossReport');

export const profitAndLossResponseSchema = z
  .object({ data: profitAndLossSchema, meta: reportMetaSchema })
  .openapi('ProfitAndLossReportResponse');

export type ProfitAndLossData = z.infer<typeof profitAndLossSchema>;
export type ProfitPeriod = z.infer<typeof profitPeriodSchema>;

// ----- GST --------------------------------------------------------------------------------------

const gstFlow = z.object({
  count: count(),
  grossPaise: paise('GST included.'),
  taxablePaise: paise(),
  gstPaise: paise(),
});

export const gstLineSchema = z.object({
  month: z.string().openapi({ example: '2026-11' }),
  gstRateBps: z.number().int().openapi({ example: 1800 }),
  grossPaise: paise('Payments minus refunds, GST included.'),
  taxablePaise: paise(),
  gstPaise: paise(),
});

export const gstSchema = z
  .object({
    gstin: z.string().nullable().openapi({ description: "The gym's GSTIN as it is now." }),
    rates: z.array(
      z.object({
        gstRateBps: z.number().int(),
        payments: gstFlow,
        refunds: gstFlow,
        netTaxablePaise: paise(),
        netGstPaise: paise(),
      }),
    ),
    lines: z.array(gstLineSchema).openapi({ description: 'Net output tax per month and rate.' }),
    months: z.array(
      z.object({
        month: z.string(),
        outputTaxablePaise: paise(),
        outputGstPaise: paise(),
        inputGstPaise: paise('GST on supplier bills entered with expenses.'),
        netGstPaise: paise('Output minus input GST.'),
      }),
    ),
    totals: z.object({
      outputTaxablePaise: paise(),
      outputGstPaise: paise(),
      inputGstPaise: paise(),
      netGstPaise: paise(),
    }),
  })
  .openapi('GstReport');

export const gstResponseSchema = z
  .object({ data: gstSchema, meta: reportMetaSchema })
  .openapi('GstReportResponse');

export type GstData = z.infer<typeof gstSchema>;
export type GstLine = z.infer<typeof gstLineSchema>;

// ----- Memberships ------------------------------------------------------------------------------

export const membershipPeriodSchema = z.object({
  period,
  newMembers: count(),
  newSales: count(),
  renewals: count(),
  returning: count(),
  salesRevenuePaise: paise(),
  expired: count().openapi({ description: 'Subscriptions that ended in the period.' }),
  renewed: count(),
  churned: count(),
  pending: count().openapi({ description: 'Ended, not renewed yet, still within the grace days.' }),
  activeMembers: count().nullable().openapi({
    description: "Members with a running membership on the period's last day (or today).",
  }),
});

export const membershipsSchema = z
  .object({
    periods: z.array(membershipPeriodSchema),
    totals: z.object({
      newMembers: count(),
      newSales: count(),
      renewals: count(),
      returning: count(),
      salesRevenuePaise: paise(),
      expired: count(),
      renewed: count(),
      churned: count(),
      pending: count(),
      renewalRate: rate('Renewed / (renewed + churned).'),
      churnRate: rate('Churned / (renewed + churned).'),
    }),
    graceDays: count(),
  })
  .openapi('MembershipsReport');

export const membershipsResponseSchema = z
  .object({ data: membershipsSchema, meta: reportMetaSchema })
  .openapi('MembershipsReportResponse');

export type MembershipsData = z.infer<typeof membershipsSchema>;
export type MembershipPeriod = z.infer<typeof membershipPeriodSchema>;

// ----- Plans ------------------------------------------------------------------------------------

export const planSalesSchema = z.object({
  planId: z.uuid(),
  name: z.string(),
  status: z.string(),
  sales: count(),
  newSales: count(),
  renewals: count(),
  returning: count(),
  revenuePaise: paise('Sale value (GST included, after discounts).'),
  discountPaise: paise(),
  revenueShare: rate('Share of membership revenue.'),
});

export const packageSalesSchema = z.object({
  packageId: z.uuid(),
  name: z.string(),
  status: z.string(),
  sales: count(),
  sessions: count(),
  revenuePaise: paise(),
  discountPaise: paise(),
  revenueShare: rate('Share of PT package revenue.'),
});

export const plansSchema = z
  .object({
    plans: z.array(planSalesSchema),
    ptPackages: z.array(packageSalesSchema),
    totals: z.object({
      membershipSales: count(),
      membershipRevenuePaise: paise(),
      ptPackageSales: count(),
      ptPackageRevenuePaise: paise(),
    }),
  })
  .openapi('PlansReport');

export const plansResponseSchema = z
  .object({ data: plansSchema, meta: reportMetaSchema })
  .openapi('PlansReportResponse');

export type PlansData = z.infer<typeof plansSchema>;

export interface PlanCsvRow {
  type: 'MEMBERSHIP_PLAN' | 'PT_PACKAGE';
  name: string;
  status: string;
  sales: number;
  revenuePaise: number;
  discountPaise: number;
}

// ----- Attendance -------------------------------------------------------------------------------

export const attendancePeriodSchema = z.object({
  period,
  visits: count(),
  members: count().openapi({ description: 'Distinct members who came.' }),
});

export const attendanceSchema = z
  .object({
    periods: z.array(attendancePeriodSchema),
    byWeekday: z.array(
      z.object({
        weekday: z.number().int().openapi({ description: '1 Monday ... 7 Sunday' }),
        visits: count(),
      }),
    ),
    byHour: z.array(
      z.object({
        hour: z.number().int().openapi({ description: "0-23, the branch's local time" }),
        visits: count(),
      }),
    ),
    heatmap: z
      .array(z.object({ weekday: z.number().int(), hour: z.number().int(), visits: count() }))
      .openapi({ description: 'Non-empty weekday x hour cells.' }),
    byBranch: z.array(
      z.object({ branchId: z.uuid(), name: z.string(), visits: count(), members: count() }),
    ),
    totals: z.object({
      visits: count(),
      uniqueMembers: count(),
      visitsPerMember: z.number().nullable(),
      qr: count(),
      desk: count(),
      overrides: count(),
      peakHour: z.number().int().nullable(),
      peakWeekday: z.number().int().nullable(),
    }),
  })
  .openapi('AttendanceReport');

export const attendanceResponseSchema = z
  .object({ data: attendanceSchema, meta: reportMetaSchema })
  .openapi('AttendanceReportResponse');

export type AttendanceData = z.infer<typeof attendanceSchema>;
export type AttendancePeriod = z.infer<typeof attendancePeriodSchema>;

// ----- Inactive members -------------------------------------------------------------------------

export const inactiveMemberSchema = z
  .object({
    memberId: z.uuid(),
    memberNumber: z.number().int(),
    fullName: z.string(),
    phone: z.string(),
    homeBranchId: z.uuid(),
    homeBranchName: z.string(),
    planName: z.string(),
    endDate: z.iso.date(),
    lastVisitOn: z.iso.date().nullable().openapi({ description: 'null: never checked in.' }),
    daysAbsent: z.number().int().nullable(),
  })
  .openapi('InactiveMember');

export const inactiveMembersResponseSchema = z
  .object({
    data: z.array(inactiveMemberSchema),
    meta: paginationMetaSchema.extend({
      days: count(),
      today: z.iso.date(),
      timezone: z.string(),
      branchIds: z.array(z.uuid()).nullable(),
    }),
  })
  .openapi('InactiveMembersReportResponse');

export type InactiveMember = z.infer<typeof inactiveMemberSchema>;

// ----- Trainers ---------------------------------------------------------------------------------

export const trainerRowSchema = z
  .object({
    staffId: z.uuid(),
    fullName: z.string(),
    role: z.string(),
    active: z.boolean().openapi({ description: 'Still on staff with a trainer profile.' }),
    sessions: count(),
    clients: count().openapi({ description: 'Distinct members trained in the range.' }),
    voidedSessions: count(),
    assignedMembers: count().openapi({ description: 'Members assigned to them now.' }),
    commissionPaise: paise(
      'Commission earned in the range; null when not yours to see.',
    ).nullable(),
  })
  .openapi('TrainerReportRow');

export const trainersResponseSchema = z
  .object({
    data: z.array(trainerRowSchema),
    meta: reportMetaSchema.extend({
      totals: z.object({ sessions: count(), commissionPaise: paise('Of the visible rows.') }),
    }),
  })
  .openapi('TrainersReportResponse');

export type TrainerRow = z.infer<typeof trainerRowSchema>;

// ----- CSV columns ------------------------------------------------------------------------------

export const collectionsCsv: CsvColumn<CollectionsPeriod>[] = [
  { header: 'period', value: (r) => r.period },
  { header: 'payments', value: (r) => r.payments },
  { header: 'refunds', value: (r) => r.refunds },
  { header: 'collected_inr', value: (r) => r.collectedPaise, money: true },
  { header: 'refunded_inr', value: (r) => r.refundedPaise, money: true },
  { header: 'net_inr', value: (r) => r.netPaise, money: true },
];

export const profitCsv: CsvColumn<ProfitPeriod>[] = [
  { header: 'period', value: (r) => r.period },
  { header: 'membership_income_inr', value: (r) => r.membershipIncomePaise, money: true },
  { header: 'pt_income_inr', value: (r) => r.ptIncomePaise, money: true },
  { header: 'income_inr', value: (r) => r.incomePaise, money: true },
  { header: 'expenses_inr', value: (r) => r.expensesPaise, money: true },
  { header: 'profit_inr', value: (r) => r.profitPaise, money: true },
];

export const gstCsv: CsvColumn<GstLine>[] = [
  { header: 'month', value: (r) => r.month },
  { header: 'gst_rate_percent', value: (r) => r.gstRateBps / 100 },
  { header: 'gross_inr', value: (r) => r.grossPaise, money: true },
  { header: 'taxable_value_inr', value: (r) => r.taxablePaise, money: true },
  { header: 'gst_inr', value: (r) => r.gstPaise, money: true },
];

export const membershipsCsv: CsvColumn<MembershipPeriod>[] = [
  { header: 'period', value: (r) => r.period },
  { header: 'new_members', value: (r) => r.newMembers },
  { header: 'new_sales', value: (r) => r.newSales },
  { header: 'renewals', value: (r) => r.renewals },
  { header: 'returning', value: (r) => r.returning },
  { header: 'sales_revenue_inr', value: (r) => r.salesRevenuePaise, money: true },
  { header: 'expired', value: (r) => r.expired },
  { header: 'renewed', value: (r) => r.renewed },
  { header: 'churned', value: (r) => r.churned },
  { header: 'pending', value: (r) => r.pending },
  { header: 'active_members', value: (r) => r.activeMembers },
];

export const plansCsv: CsvColumn<PlanCsvRow>[] = [
  { header: 'type', value: (r) => r.type },
  { header: 'name', value: (r) => r.name },
  { header: 'status', value: (r) => r.status },
  { header: 'sales', value: (r) => r.sales },
  { header: 'revenue_inr', value: (r) => r.revenuePaise, money: true },
  { header: 'discount_inr', value: (r) => r.discountPaise, money: true },
];

export const attendanceCsv: CsvColumn<AttendancePeriod>[] = [
  { header: 'period', value: (r) => r.period },
  { header: 'visits', value: (r) => r.visits },
  { header: 'members', value: (r) => r.members },
];

export const inactiveMembersCsv: CsvColumn<InactiveMember>[] = [
  { header: 'member_number', value: (r) => r.memberNumber },
  { header: 'full_name', value: (r) => r.fullName },
  { header: 'phone', value: (r) => r.phone },
  { header: 'home_branch', value: (r) => r.homeBranchName },
  { header: 'plan', value: (r) => r.planName },
  { header: 'membership_ends', value: (r) => r.endDate },
  { header: 'last_visit', value: (r) => r.lastVisitOn },
  { header: 'days_absent', value: (r) => r.daysAbsent },
];

export const trainersCsv: CsvColumn<TrainerRow>[] = [
  { header: 'trainer', value: (r) => r.fullName },
  { header: 'role', value: (r) => r.role },
  { header: 'active', value: (r) => r.active },
  { header: 'sessions', value: (r) => r.sessions },
  { header: 'clients', value: (r) => r.clients },
  { header: 'voided_sessions', value: (r) => r.voidedSessions },
  { header: 'assigned_members', value: (r) => r.assignedMembers },
  { header: 'commission_inr', value: (r) => r.commissionPaise, money: true },
];
