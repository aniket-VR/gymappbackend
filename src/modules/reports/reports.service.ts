import { type TenantDb, withReportTenant } from '../../config/tenancy.js';
import type { GymRole } from '../../generated/prisma/client.js';
import type { TenantContext } from '../../middlewares/requireGymPermission.js';
import { addDays, type CalendarDate, daysBetween, dateString, todayIn } from '../../utils/dates.js';
import { BadRequestError, ForbiddenError, ValidationError } from '../../utils/errors.js';
import { type PaginationMeta, toSkipTake } from '../../utils/pagination.js';
import { monthOf, monthStart } from '../expenses/expenses.rules.js';
import { payoutRolesFor } from '../expenses/expenses.service.js';
import { assertBranchInScope } from '../members/members.service.js';
import { listDues } from '../payments/payments.repository.js';
import { canManageRole, hasPermission } from '../roles/roles.permissions.js';
import { accessBranchesOf, isWithinBranchScope } from '../staff/staff.guards.js';
import * as repository from './reports.repository.js';
import type { ReportScope } from './reports.repository.js';
import {
  type DateRange,
  DEFAULT_RENEWAL_GRACE_DAYS,
  defaultGroup,
  EXPIRING_SOON_DAYS,
  MAX_CSV_ROWS,
  periodsBetween,
  rangeProblem,
  ratio,
  type ReportGroup,
  resolveRange,
  snapshotDay,
} from './reports.rules.js';
import type {
  AttendanceData,
  CollectionsData,
  DashboardData,
  GstData,
  InactiveMember,
  MembershipsData,
  PlanCsvRow,
  PlansData,
  ProfitAndLossData,
  ReportMeta,
  TrainerRow,
} from './reports.types.js';
import type {
  DashboardQuery,
  InactiveMembersQuery,
  MembershipsQuery,
  PeriodReportQuery,
  RangeReportQuery,
} from './reports.validation.js';

const FALLBACK_TIMEZONE = 'Asia/Kolkata';
const PAYMENT_METHODS = ['CASH', 'UPI', 'CARD', 'BANK_TRANSFER', 'CHEQUE', 'OTHER'] as const;

type Branch = Awaited<ReturnType<typeof repository.listBranches>>[number];

/** Where a report looks (branches) and what "today" is there. */
interface ReportContext {
  scope: ReportScope;
  timezone: string;
  today: CalendarDate;
  /** Branches in scope, oldest first (for names in breakdowns). */
  branches: Branch[];
}

/**
 * The caller's report scope. A `branchId` must be in their branch scope (403 BRANCH_RESTRICTED)
 * and belong to the gym (400 INVALID_BRANCH); without one, every branch they may see. "Today" is
 * the chosen branch's date, else that of the first branch in scope.
 */
async function reportContext(
  db: TenantDb,
  tenant: TenantContext,
  branchId: string | undefined,
): Promise<ReportContext> {
  if (branchId) assertBranchInScope(tenant, branchId);
  const all = await repository.listBranches(db, tenant.gymId);
  const branchIds = branchId ? [branchId] : tenant.branchIds;
  const branches = branchIds ? all.filter((b) => branchIds.includes(b.id)) : all;
  if (branchId && branches.length === 0) {
    throw new BadRequestError('This branch does not belong to the gym', 'INVALID_BRANCH');
  }
  const timezone = branches[0]?.timezone ?? FALLBACK_TIMEZONE;
  return {
    scope: { gymId: tenant.gymId, branchIds },
    timezone,
    today: todayIn(timezone),
    branches,
  };
}

/** The requested range (default: month to date), checked again now that defaults are filled in. */
function rangeOf(
  query: { from?: string | undefined; to?: string | undefined },
  today: CalendarDate,
): DateRange {
  const range = resolveRange(query, today);
  const problem = rangeProblem(range.from, range.to);
  if (problem) {
    throw new ValidationError([{ location: 'query', path: 'to', message: problem }]);
  }
  return range;
}

function metaOf(ctx: ReportContext, range: DateRange, groupBy?: ReportGroup): ReportMeta {
  return {
    from: range.from,
    to: range.to,
    ...(groupBy ? { groupBy } : {}),
    timezone: ctx.timezone,
    today: ctx.today,
    branchIds: ctx.scope.branchIds,
    generatedAt: new Date().toISOString(),
  };
}

/** Whose salary and commission payouts the caller may see: null = everyone's (owners). */
const payoutRolesOf = (tenant: TenantContext): GymRole[] | null =>
  tenant.role === 'OWNER' ? null : payoutRolesFor(tenant.role);

const sum = <T>(rows: readonly T[], pick: (row: T) => number) =>
  rows.reduce((total, row) => total + pick(row), 0);

function flowOf(rows: repository.PaymentAggregate[]) {
  const collected = sum(
    rows.filter((r) => r.kind === 'PAYMENT'),
    (r) => r.amountPaise,
  );
  const refunded = sum(
    rows.filter((r) => r.kind === 'REFUND'),
    (r) => r.amountPaise,
  );
  return { collectedPaise: collected, refundedPaise: refunded, netPaise: collected - refunded };
}

const groupOf = (query: { groupBy?: ReportGroup | undefined }, range: DateRange) =>
  query.groupBy ?? defaultGroup(range);

// ----- Dashboard --------------------------------------------------------------------------------

/** Today's and this month's key numbers for the owner dashboard. */
export async function getDashboard(
  tenant: TenantContext,
  query: DashboardQuery,
): Promise<{ data: DashboardData; meta: ReportMeta }> {
  return withReportTenant(tenant, async (db) => {
    const ctx = await reportContext(db, tenant, query.branchId);
    const month = { from: monthStart(monthOf(ctx.today)), to: ctx.today };
    const today = { from: ctx.today, to: ctx.today };
    const payments = await repository.paymentAggregates(db, ctx.scope, month, 'day');
    const expenses = await repository.expenseAggregates(
      db,
      ctx.scope,
      month,
      'month',
      payoutRolesOf(tenant),
    );
    const dues = await listDues(
      db,
      tenant.gymId,
      { branchIds: ctx.scope.branchIds },
      {
        skip: 0,
        take: 0,
      },
    );
    const snapshot = await repository.membershipSnapshot(
      db,
      ctx.scope,
      ctx.today,
      EXPIRING_SOON_DAYS,
    );
    const joined = await repository.newMembers(db, ctx.scope, month, 'month');
    const sales = await repository.salesByPeriod(
      db,
      ctx.scope,
      month,
      'month',
      DEFAULT_RENEWAL_GRACE_DAYS,
    );
    const visitsToday = await repository.visitTotals(db, ctx.scope, today);
    const visitsMonth = await repository.visitTotals(db, ctx.scope, month);
    const sessions = await repository.countSessions(db, ctx.scope, month);

    const monthFlow = flowOf(payments);
    return {
      data: {
        collections: {
          todayNetPaise: flowOf(payments.filter((p) => p.period === ctx.today)).netPaise,
          monthCollectedPaise: monthFlow.collectedPaise,
          monthRefundedPaise: monthFlow.refundedPaise,
          monthNetPaise: monthFlow.netPaise,
        },
        expenses: { monthPaise: sum(expenses, (e) => e.amountPaise) },
        dues: { totalDuePaise: dues.totalDuePaise, sales: dues.total },
        members: {
          running: snapshot.running,
          frozen: snapshot.frozen,
          expiringSoon: snapshot.expiringSoon,
          newThisMonth: sum([...joined.values()], (n) => n),
        },
        sales: {
          monthCount: sum(sales, (s) => s.count),
          monthRevenuePaise: sum(sales, (s) => s.revenuePaise),
        },
        attendance: { todayVisits: visitsToday.visits, monthVisits: visitsMonth.visits },
        pt: { monthSessions: sessions },
      },
      meta: metaOf(ctx, month),
    };
  });
}

// ----- Collections ------------------------------------------------------------------------------

/** Money received and refunded, per period, payment method, branch and kind of sale. */
export async function getCollections(
  tenant: TenantContext,
  query: PeriodReportQuery,
): Promise<{ data: CollectionsData; meta: ReportMeta }> {
  return withReportTenant(tenant, async (db) => {
    const ctx = await reportContext(db, tenant, query.branchId);
    const range = rangeOf(query, ctx.today);
    const group = groupOf(query, range);
    const rows = await repository.paymentAggregates(db, ctx.scope, range, group);
    const countOf = (list: repository.PaymentAggregate[], kind: 'PAYMENT' | 'REFUND') =>
      sum(
        list.filter((r) => r.kind === kind),
        (r) => r.count,
      );
    return {
      data: {
        periods: periodsBetween(range, group).map((period) => {
          const inPeriod = rows.filter((r) => r.period === period);
          return {
            period,
            ...flowOf(inPeriod),
            payments: countOf(inPeriod, 'PAYMENT'),
            refunds: countOf(inPeriod, 'REFUND'),
          };
        }),
        byMethod: PAYMENT_METHODS.map((method) => ({
          method,
          ...flowOf(rows.filter((r) => r.method === method)),
        })),
        byBranch: ctx.branches.map((b) => ({
          branchId: b.id,
          name: b.name,
          ...flowOf(rows.filter((r) => r.branchId === b.id)),
        })),
        bySale: {
          membership: flowOf(rows.filter((r) => r.saleType === 'MEMBERSHIP')),
          pt: flowOf(rows.filter((r) => r.saleType === 'PT')),
        },
        totals: {
          ...flowOf(rows),
          payments: countOf(rows, 'PAYMENT'),
          refunds: countOf(rows, 'REFUND'),
        },
      },
      meta: metaOf(ctx, range, group),
    };
  });
}

// ----- Profit and loss --------------------------------------------------------------------------

/**
 * Cash-basis profit and loss: money received (net of refunds) minus money spent. Needs
 * payroll:manage on top of reports:read, since it includes salaries.
 */
export async function getProfitAndLoss(
  tenant: TenantContext,
  query: PeriodReportQuery,
): Promise<{ data: ProfitAndLossData; meta: ReportMeta }> {
  if (!hasPermission(tenant.role, 'payroll:manage')) {
    throw new ForbiddenError(`Your role (${tenant.role}) cannot do this`, 'INSUFFICIENT_ROLE');
  }
  return withReportTenant(tenant, async (db) => {
    const ctx = await reportContext(db, tenant, query.branchId);
    const range = rangeOf(query, ctx.today);
    const group = groupOf(query, range);
    const payoutRoles = payoutRolesOf(tenant);
    const payments = await repository.paymentAggregates(db, ctx.scope, range, group);
    const expenses = await repository.expenseAggregates(db, ctx.scope, range, group, payoutRoles);

    const incomeOf = (rows: repository.PaymentAggregate[]) => ({
      incomePaise: flowOf(rows).netPaise,
      membershipIncomePaise: flowOf(rows.filter((r) => r.saleType === 'MEMBERSHIP')).netPaise,
      ptIncomePaise: flowOf(rows.filter((r) => r.saleType === 'PT')).netPaise,
    });
    const periods = periodsBetween(range, group).map((period) => {
      const income = incomeOf(payments.filter((p) => p.period === period));
      const spent = sum(
        expenses.filter((e) => e.period === period),
        (e) => e.amountPaise,
      );
      return { period, ...income, expensesPaise: spent, profitPaise: income.incomePaise - spent };
    });

    const categories = new Map<string, ProfitAndLossData['expensesByCategory'][number]>();
    for (const e of expenses) {
      const entry = categories.get(e.categoryId) ?? {
        categoryId: e.categoryId,
        name: e.categoryName,
        kind: e.kind,
        expenses: 0,
        amountPaise: 0,
      };
      entry.expenses += e.count;
      entry.amountPaise += e.amountPaise;
      categories.set(e.categoryId, entry);
    }
    const byKind = (kind: repository.ExpenseAggregate['kind']) =>
      sum(
        expenses.filter((e) => e.kind === kind),
        (e) => e.amountPaise,
      );
    const income = incomeOf(payments);
    const spent = sum(expenses, (e) => e.amountPaise);
    return {
      data: {
        periods,
        expensesByCategory: [...categories.values()].sort(
          (a, b) => b.amountPaise - a.amountPaise || a.name.localeCompare(b.name),
        ),
        totals: {
          ...income,
          expensesPaise: spent,
          generalExpensesPaise: byKind('GENERAL'),
          salaryPaise: byKind('SALARY'),
          commissionPaise: byKind('PT_COMMISSION'),
          profitPaise: income.incomePaise - spent,
          marginRate: ratio(income.incomePaise - spent, income.incomePaise),
        },
        payoutsIncluded: payoutRoles === null ? 'ALL' : 'BELOW_YOUR_ROLE',
      },
      meta: metaOf(ctx, range, group),
    };
  });
}

// ----- GST --------------------------------------------------------------------------------------

/**
 * GST collected on payments (net of refunds) per rate and month, split exactly as on the
 * receipts, and input GST from expenses.
 */
export async function getGst(
  tenant: TenantContext,
  query: RangeReportQuery,
): Promise<{ data: GstData; meta: ReportMeta }> {
  return withReportTenant(tenant, async (db) => {
    const ctx = await reportContext(db, tenant, query.branchId);
    const range = rangeOf(query, ctx.today);
    const rows = await repository.gstAggregates(db, ctx.scope, range);
    const expenses = await repository.expenseAggregates(
      db,
      ctx.scope,
      range,
      'month',
      payoutRolesOf(tenant),
    );
    const gym = await db.gym.findUnique({ where: { id: tenant.gymId }, select: { gstin: true } });

    const flow = (list: repository.GstAggregate[]) => {
      const gross = sum(list, (r) => r.grossPaise);
      const taxable = sum(list, (r) => r.taxablePaise);
      return {
        count: sum(list, (r) => r.count),
        grossPaise: gross,
        taxablePaise: taxable,
        gstPaise: gross - taxable,
      };
    };
    const net = (list: repository.GstAggregate[]) => {
      const paid = flow(list.filter((r) => r.kind === 'PAYMENT'));
      const refunded = flow(list.filter((r) => r.kind === 'REFUND'));
      return {
        grossPaise: paid.grossPaise - refunded.grossPaise,
        taxablePaise: paid.taxablePaise - refunded.taxablePaise,
        gstPaise: paid.gstPaise - refunded.gstPaise,
      };
    };

    const rates = [...new Set(rows.map((r) => r.gstRateBps))].sort((a, b) => a - b);
    const months = periodsBetween(range, 'month');
    const lines = months.flatMap((month) =>
      rates
        .map((gstRateBps) => ({
          month,
          gstRateBps,
          ...net(rows.filter((r) => r.month === month && r.gstRateBps === gstRateBps)),
        }))
        .filter((line) =>
          rows.some((r) => r.month === line.month && r.gstRateBps === line.gstRateBps),
        ),
    );
    const monthRows = months.map((month) => {
      const output = net(rows.filter((r) => r.month === month));
      const input = sum(
        expenses.filter((e) => e.period === month),
        (e) => e.gstPaise,
      );
      return {
        month,
        outputTaxablePaise: output.taxablePaise,
        outputGstPaise: output.gstPaise,
        inputGstPaise: input,
        netGstPaise: output.gstPaise - input,
      };
    });
    const output = net(rows);
    const input = sum(expenses, (e) => e.gstPaise);
    return {
      data: {
        gstin: gym?.gstin ?? null,
        rates: rates.map((gstRateBps) => {
          const atRate = rows.filter((r) => r.gstRateBps === gstRateBps);
          const n = net(atRate);
          return {
            gstRateBps,
            payments: flow(atRate.filter((r) => r.kind === 'PAYMENT')),
            refunds: flow(atRate.filter((r) => r.kind === 'REFUND')),
            netTaxablePaise: n.taxablePaise,
            netGstPaise: n.gstPaise,
          };
        }),
        lines,
        months: monthRows,
        totals: {
          outputTaxablePaise: output.taxablePaise,
          outputGstPaise: output.gstPaise,
          inputGstPaise: input,
          netGstPaise: output.gstPaise - input,
        },
      },
      meta: metaOf(ctx, range, 'month'),
    };
  });
}

// ----- Memberships ------------------------------------------------------------------------------

/** New members, sales (new / renewal / returning), expiries and their outcome, active members. */
export async function getMemberships(
  tenant: TenantContext,
  query: MembershipsQuery,
): Promise<{ data: MembershipsData; meta: ReportMeta }> {
  return withReportTenant(tenant, async (db) => {
    const ctx = await reportContext(db, tenant, query.branchId);
    const range = rangeOf(query, ctx.today);
    const group = groupOf(query, range);
    const keys = periodsBetween(range, group);
    const joined = await repository.newMembers(db, ctx.scope, range, group);
    const sales = await repository.salesByPeriod(db, ctx.scope, range, group, query.graceDays);
    const expiries = await repository.expiriesByPeriod(
      db,
      ctx.scope,
      range,
      group,
      query.graceDays,
      ctx.today,
    );
    const snapshots = new Map(keys.map((k) => [k, snapshotDay(k, group, ctx.today)]));
    const days = [...snapshots.values()].filter((d): d is CalendarDate => d !== null);
    const active = await repository.activeMembersOn(db, ctx.scope, days);

    const salesOf = (period: string | null, type: repository.SalesAggregate['saleType']) =>
      sum(
        sales.filter((s) => (period === null || s.period === period) && s.saleType === type),
        (s) => s.count,
      );
    const periods = keys.map((period) => {
      const expiry = expiries.find((e) => e.period === period);
      const day = snapshots.get(period) ?? null;
      return {
        period,
        newMembers: joined.get(period) ?? 0,
        newSales: salesOf(period, 'NEW'),
        renewals: salesOf(period, 'RENEWAL'),
        returning: salesOf(period, 'RETURNING'),
        salesRevenuePaise: sum(
          sales.filter((s) => s.period === period),
          (s) => s.revenuePaise,
        ),
        expired: expiry?.expired ?? 0,
        renewed: expiry?.renewed ?? 0,
        churned: expiry?.churned ?? 0,
        pending: expiry?.pending ?? 0,
        activeMembers: day === null ? null : (active.get(day) ?? 0),
      };
    });
    const renewed = sum(expiries, (e) => e.renewed);
    const churned = sum(expiries, (e) => e.churned);
    return {
      data: {
        periods,
        totals: {
          newMembers: sum([...joined.values()], (n) => n),
          newSales: salesOf(null, 'NEW'),
          renewals: salesOf(null, 'RENEWAL'),
          returning: salesOf(null, 'RETURNING'),
          salesRevenuePaise: sum(sales, (s) => s.revenuePaise),
          expired: sum(expiries, (e) => e.expired),
          renewed,
          churned,
          pending: sum(expiries, (e) => e.pending),
          renewalRate: ratio(renewed, renewed + churned),
          churnRate: ratio(churned, renewed + churned),
        },
        graceDays: query.graceDays,
      },
      meta: metaOf(ctx, range, group),
    };
  });
}

// ----- Plans ------------------------------------------------------------------------------------

/** Plan mix: membership plans and PT packages sold in the range, by revenue. */
export async function getPlans(
  tenant: TenantContext,
  query: RangeReportQuery,
): Promise<{ data: PlansData; meta: ReportMeta }> {
  return withReportTenant(tenant, async (db) => {
    const ctx = await reportContext(db, tenant, query.branchId);
    const range = rangeOf(query, ctx.today);
    const plans = await repository.salesByPlan(db, ctx.scope, range, DEFAULT_RENEWAL_GRACE_DAYS);
    const packages = await repository.salesByPtPackage(db, ctx.scope, range);
    const planRevenue = sum(plans, (p) => p.revenuePaise);
    const packageRevenue = sum(packages, (p) => p.revenuePaise);
    return {
      data: {
        plans: plans.map((p) => ({
          planId: p.planId,
          name: p.name,
          status: p.status,
          sales: p.count,
          newSales: p.newCount,
          renewals: p.renewalCount,
          returning: p.returningCount,
          revenuePaise: p.revenuePaise,
          discountPaise: p.discountPaise,
          revenueShare: ratio(p.revenuePaise, planRevenue),
        })),
        ptPackages: packages.map((p) => ({
          packageId: p.packageId,
          name: p.name,
          status: p.status,
          sales: p.count,
          sessions: p.sessions,
          revenuePaise: p.revenuePaise,
          discountPaise: p.discountPaise,
          revenueShare: ratio(p.revenuePaise, packageRevenue),
        })),
        totals: {
          membershipSales: sum(plans, (p) => p.count),
          membershipRevenuePaise: planRevenue,
          ptPackageSales: sum(packages, (p) => p.count),
          ptPackageRevenuePaise: packageRevenue,
        },
      },
      meta: metaOf(ctx, range),
    };
  });
}

export const planCsvRows = (data: PlansData): PlanCsvRow[] => [
  ...data.plans.map((p) => ({ type: 'MEMBERSHIP_PLAN' as const, ...p })),
  ...data.ptPackages.map((p) => ({ type: 'PT_PACKAGE' as const, ...p })),
];

// ----- Attendance -------------------------------------------------------------------------------

const peakOf = (cells: { key: number; visits: number }[]) =>
  cells.reduce<{ key: number; visits: number } | null>(
    (best, c) => (c.visits > 0 && (!best || c.visits > best.visits) ? c : best),
    null,
  )?.key ?? null;

/** Visits per period, busiest weekdays and hours, and per branch. */
export async function getAttendance(
  tenant: TenantContext,
  query: PeriodReportQuery,
): Promise<{ data: AttendanceData; meta: ReportMeta }> {
  return withReportTenant(tenant, async (db) => {
    const ctx = await reportContext(db, tenant, query.branchId);
    const range = rangeOf(query, ctx.today);
    const group = groupOf(query, range);
    const { periods, branches, totals } = await repository.visitSummary(
      db,
      ctx.scope,
      range,
      group,
    );
    const heatmap = await repository.visitHeatmap(db, ctx.scope, range);

    const byWeekday = [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
      weekday,
      visits: sum(
        heatmap.filter((c) => c.weekday === weekday),
        (c) => c.visits,
      ),
    }));
    const byHour = Array.from({ length: 24 }, (_, hour) => ({
      hour,
      visits: sum(
        heatmap.filter((c) => c.hour === hour),
        (c) => c.visits,
      ),
    }));
    return {
      data: {
        periods: periodsBetween(range, group).map((period) => {
          const row = periods.find((p) => p.period === period);
          return { period, visits: row?.visits ?? 0, members: row?.members ?? 0 };
        }),
        byWeekday,
        byHour,
        heatmap,
        byBranch: ctx.branches.map((b) => ({
          branchId: b.id,
          name: b.name,
          visits: branches.get(b.id)?.visits ?? 0,
          members: branches.get(b.id)?.members ?? 0,
        })),
        totals: {
          visits: totals.visits,
          uniqueMembers: totals.members,
          visitsPerMember:
            totals.members > 0 ? Math.round((totals.visits / totals.members) * 100) / 100 : null,
          qr: totals.qr,
          desk: totals.desk,
          overrides: totals.overrides,
          peakHour: peakOf(byHour.map((h) => ({ key: h.hour, visits: h.visits }))),
          peakWeekday: peakOf(byWeekday.map((d) => ({ key: d.weekday, visits: d.visits }))),
        },
      },
      meta: metaOf(ctx, range, group),
    };
  });
}

// ----- Inactive members -------------------------------------------------------------------------

/**
 * Members with a running (not frozen) membership who have not come in for `days` days, longest
 * absent first. `all` (CSV) returns up to MAX_CSV_ROWS rows instead of one page.
 */
export async function getInactiveMembers(
  tenant: TenantContext,
  query: InactiveMembersQuery,
  all = false,
): Promise<{
  data: InactiveMember[];
  meta: PaginationMeta & {
    days: number;
    today: string;
    timezone: string;
    branchIds: string[] | null;
  };
}> {
  return withReportTenant(tenant, async (db) => {
    const ctx = await reportContext(db, tenant, query.branchId);
    const cutoff = addDays(ctx.today, -query.days);
    const page = all ? { skip: 0, take: MAX_CSV_ROWS } : toSkipTake(query);
    const { items, total } = await repository.inactiveMembers(
      db,
      ctx.scope,
      ctx.today,
      cutoff,
      page,
    );
    const names = new Map(ctx.branches.map((b) => [b.id, b.name]));
    return {
      data: items.map((m) => {
        const lastVisitOn = m.lastVisitOn ? dateString(m.lastVisitOn) : null;
        return {
          memberId: m.memberId,
          memberNumber: m.memberNumber,
          fullName: m.fullName,
          phone: m.phone,
          homeBranchId: m.homeBranchId,
          homeBranchName: names.get(m.homeBranchId) ?? '',
          planName: m.planName,
          endDate: dateString(m.endDate),
          lastVisitOn,
          daysAbsent: lastVisitOn ? daysBetween(lastVisitOn, ctx.today) : null,
        };
      }),
      meta: {
        page: all ? 1 : query.page,
        pageSize: all ? MAX_CSV_ROWS : query.pageSize,
        total,
        days: query.days,
        today: ctx.today,
        timezone: ctx.timezone,
        branchIds: ctx.scope.branchIds,
      },
    };
  });
}

// ----- Trainers ---------------------------------------------------------------------------------

/**
 * PT sessions, clients and assigned members per trainer. Commission only for trainers whose pay
 * the caller may see (payroll:manage and a lower rank; owners: everyone), else null.
 */
export async function getTrainers(
  tenant: TenantContext,
  query: RangeReportQuery,
): Promise<{
  data: TrainerRow[];
  meta: ReportMeta & { totals: { sessions: number; commissionPaise: number } };
}> {
  return withReportTenant(tenant, async (db) => {
    const ctx = await reportContext(db, tenant, query.branchId);
    const range = rangeOf(query, ctx.today);
    const staff = await repository.listTrainerStaff(db, tenant.gymId);
    const sessions = await repository.sessionsByTrainer(db, ctx.scope, range);
    const assigned = await repository.assignedMembersByTrainer(db, ctx.scope);
    const seesPay = hasPermission(tenant.role, 'payroll:manage');
    const inScope = (s: (typeof staff)[number]) =>
      query.branchId
        ? accessBranchesOf(s)?.includes(query.branchId) !== false
        : isWithinBranchScope(tenant, accessBranchesOf(s));

    const rows = staff
      .filter((s) => {
        const active = s.status === 'ACTIVE' && s.trainerProfile !== null;
        return sessions.has(s.id) || assigned.has(s.id) || (active && inScope(s));
      })
      .map((s) => {
        const delivered = sessions.get(s.id);
        return {
          staffId: s.id,
          fullName: s.user.fullName,
          role: s.role,
          active: s.status === 'ACTIVE' && s.trainerProfile !== null,
          sessions: delivered?.sessions ?? 0,
          clients: delivered?.clients ?? 0,
          voidedSessions: delivered?.voided ?? 0,
          assignedMembers: assigned.get(s.id) ?? 0,
          commissionPaise:
            seesPay && canManageRole(tenant.role, s.role)
              ? (delivered?.commissionPaise ?? 0)
              : null,
        };
      })
      .sort((a, b) => b.sessions - a.sessions || a.fullName.localeCompare(b.fullName));
    return {
      data: rows,
      meta: {
        ...metaOf(ctx, range),
        totals: {
          sessions: sum(rows, (r) => r.sessions),
          commissionPaise: sum(rows, (r) => r.commissionPaise ?? 0),
        },
      },
    };
  });
}
