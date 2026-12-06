import type { TenantDb } from '../../config/tenancy.js';
import { Prisma } from '../../generated/prisma/client.js';
import type { GymRole } from '../../generated/prisma/client.js';
import { addDays, type CalendarDate } from '../../utils/dates.js';
import type { DateRange, ReportGroup } from './reports.rules.js';

// Read-only aggregates for reports. Every query names the gym explicitly (layer 1) and runs under
// RLS in a read-only transaction (withReportTenant, layer 2). Dates are the rows' own local
// calendar dates (paid_on, spent_on, visit_date...), already in their branch's time zone.
// Identifiers interpolated with Prisma.raw come from this file only, never from a request.

export interface ReportScope {
  gymId: string;
  /** Branches to include; null = every branch. */
  branchIds: string[] | null;
}

const num = (value: bigint | number | null | undefined): number => Number(value ?? 0);

/** `AND <column> IN (branches)` when the report is limited to some branches. */
function inBranches(column: string, branchIds: string[] | null): Prisma.Sql {
  return branchIds
    ? Prisma.sql`AND ${Prisma.raw(column)} = ANY(${branchIds}::uuid[])`
    : Prisma.empty;
}

/** The SQL twin of periodKey(): the bucket a DATE column falls in, as text. */
export function bucketSql(group: ReportGroup, column: string): Prisma.Sql {
  const col = Prisma.raw(column);
  switch (group) {
    case 'day':
      return Prisma.sql`to_char(${col}, 'YYYY-MM-DD')`;
    case 'week':
      return Prisma.sql`to_char(${col} - (extract(isodow FROM ${col})::int - 1), 'YYYY-MM-DD')`;
    case 'month':
      return Prisma.sql`to_char(${col}, 'YYYY-MM')`;
  }
}

/**
 * created_at bounds wide enough for every time zone (UTC-12 to UTC+14), so the
 * (gym_id, created_at) index narrows the scan before the exact local-date filter.
 */
const createdBounds = (range: DateRange) => ({
  after: `${addDays(range.from, -1)}T00:00:00Z`,
  before: `${addDays(range.to, 2)}T00:00:00Z`,
});

// ----- Payments ---------------------------------------------------------------------------------

export interface PaymentAggregate {
  period: string;
  kind: 'PAYMENT' | 'REFUND';
  method: string;
  branchId: string;
  saleType: 'MEMBERSHIP' | 'PT';
  count: number;
  amountPaise: number;
}

/** Live (not voided) payments and refunds by period, kind, method, branch and kind of sale. */
export async function paymentAggregates(
  db: TenantDb,
  scope: ReportScope,
  range: DateRange,
  group: ReportGroup,
): Promise<PaymentAggregate[]> {
  const rows = await db.$queryRaw<
    {
      period: string;
      kind: 'PAYMENT' | 'REFUND';
      method: string;
      branch_id: string;
      sale_type: 'MEMBERSHIP' | 'PT';
      count: number;
      amount: bigint;
    }[]
  >`
    SELECT ${bucketSql(group, 'p.paid_on')} AS period, p.kind::text AS kind,
           p.method::text AS method, p.branch_id,
           CASE WHEN p.subscription_id IS NOT NULL THEN 'MEMBERSHIP' ELSE 'PT' END AS sale_type,
           count(*)::int AS count, sum(p.amount_paise)::bigint AS amount
      FROM payments p
     WHERE p.gym_id = ${scope.gymId}::uuid AND p.voided_at IS NULL
       AND p.paid_on BETWEEN ${range.from}::date AND ${range.to}::date
       ${inBranches('p.branch_id', scope.branchIds)}
     GROUP BY 1, 2, 3, 4, 5`;
  return rows.map((r) => ({
    period: r.period,
    kind: r.kind,
    method: r.method,
    branchId: r.branch_id,
    saleType: r.sale_type,
    count: r.count,
    amountPaise: num(r.amount),
  }));
}

export interface GstAggregate {
  month: string;
  kind: 'PAYMENT' | 'REFUND';
  gstRateBps: number;
  count: number;
  grossPaise: number;
  taxablePaise: number;
}

/**
 * Live payments and refunds by month, kind and the sale's GST rate. The taxable value is split
 * per payment exactly as on its receipt (splitInclusiveGst: round(total * 10000 / (10000 + rate)),
 * ties up), then summed, so the report always agrees with the receipts.
 */
export async function gstAggregates(
  db: TenantDb,
  scope: ReportScope,
  range: DateRange,
): Promise<GstAggregate[]> {
  const rows = await db.$queryRaw<
    {
      month: string;
      kind: 'PAYMENT' | 'REFUND';
      rate: number;
      count: number;
      gross: bigint;
      taxable: bigint;
    }[]
  >`
    SELECT month, kind, rate::int AS rate, count(*)::int AS count, sum(amount)::bigint AS gross,
           sum((2 * amount * 10000 + (10000 + rate)) / (2 * (10000 + rate)))::bigint AS taxable
      FROM (
        SELECT to_char(p.paid_on, 'YYYY-MM') AS month, p.kind::text AS kind,
               p.amount_paise::bigint AS amount,
               COALESCE(s.gst_rate_bps, c.gst_rate_bps, 0)::bigint AS rate
          FROM payments p
          LEFT JOIN member_subscriptions s ON s.gym_id = p.gym_id AND s.id = p.subscription_id
          LEFT JOIN pt_credits c ON c.gym_id = p.gym_id AND c.id = p.pt_credit_id
         WHERE p.gym_id = ${scope.gymId}::uuid AND p.voided_at IS NULL
           AND p.paid_on BETWEEN ${range.from}::date AND ${range.to}::date
           ${inBranches('p.branch_id', scope.branchIds)}
      ) t
     GROUP BY month, kind, rate`;
  return rows.map((r) => ({
    month: r.month,
    kind: r.kind,
    gstRateBps: num(r.rate),
    count: r.count,
    grossPaise: num(r.gross),
    taxablePaise: num(r.taxable),
  }));
}

// ----- Expenses ---------------------------------------------------------------------------------

export interface ExpenseAggregate {
  period: string;
  categoryId: string;
  categoryName: string;
  kind: 'GENERAL' | 'SALARY' | 'PT_COMMISSION';
  count: number;
  amountPaise: number;
  gstPaise: number;
}

/**
 * Live expenses by period and category. `payoutRoles`: whose salary and commission payouts the
 * caller may see (null = everyone's, for owners); general expenses are always included.
 */
export async function expenseAggregates(
  db: TenantDb,
  scope: ReportScope,
  range: DateRange,
  group: ReportGroup,
  payoutRoles: GymRole[] | null,
): Promise<ExpenseAggregate[]> {
  const visibility = payoutRoles
    ? Prisma.sql`AND (e.kind = 'GENERAL' OR s.role::text = ANY(${payoutRoles}::text[]))`
    : Prisma.empty;
  const rows = await db.$queryRaw<
    {
      period: string;
      category_id: string;
      category_name: string;
      kind: ExpenseAggregate['kind'];
      count: number;
      amount: bigint;
      gst: bigint;
    }[]
  >`
    SELECT ${bucketSql(group, 'e.spent_on')} AS period, e.category_id, c.name AS category_name,
           e.kind::text AS kind, count(*)::int AS count,
           sum(e.amount_paise)::bigint AS amount, sum(e.gst_paise)::bigint AS gst
      FROM expenses e
      JOIN expense_categories c ON c.gym_id = e.gym_id AND c.id = e.category_id
      LEFT JOIN gym_staff s ON s.gym_id = e.gym_id AND s.id = e.staff_id
     WHERE e.gym_id = ${scope.gymId}::uuid AND e.voided_at IS NULL
       AND e.spent_on BETWEEN ${range.from}::date AND ${range.to}::date
       ${inBranches('e.branch_id', scope.branchIds)}
       ${visibility}
     GROUP BY 1, 2, 3, 4`;
  return rows.map((r) => ({
    period: r.period,
    categoryId: r.category_id,
    categoryName: r.category_name,
    kind: r.kind,
    count: r.count,
    amountPaise: num(r.amount),
    gstPaise: num(r.gst),
  }));
}

// ----- Members and subscriptions ----------------------------------------------------------------

/** New member records per period (by join date, at their home branch). */
export async function newMembers(
  db: TenantDb,
  scope: ReportScope,
  range: DateRange,
  group: ReportGroup,
): Promise<Map<string, number>> {
  const rows = await db.$queryRaw<{ period: string; count: number }[]>`
    SELECT ${bucketSql(group, 'm.joined_on')} AS period, count(*)::int AS count
      FROM members m
     WHERE m.gym_id = ${scope.gymId}::uuid
       AND m.joined_on BETWEEN ${range.from}::date AND ${range.to}::date
       ${inBranches('m.home_branch_id', scope.branchIds)}
     GROUP BY 1`;
  return new Map(rows.map((r) => [r.period, r.count]));
}

/**
 * Non-cancelled subscriptions sold in the range (sale date in the selling branch's time zone),
 * each classified NEW / RENEWAL / RETURNING like saleType(): against the end of the member's
 * previous non-cancelled subscription (the one starting just before it, at any branch). Live
 * subscriptions never overlap, so that one ends last of all earlier ones: an index lookup.
 */
function classifiedSales(scope: ReportScope, range: DateRange, graceDays: number): Prisma.Sql {
  const bounds = createdBounds(range);
  return Prisma.sql`
    SELECT sold.*,
           CASE WHEN prev.prev_end IS NULL THEN 'NEW'
                WHEN sold.start_date <= prev.prev_end + 1 + ${graceDays}::int THEN 'RENEWAL'
                ELSE 'RETURNING' END AS sale_type
      FROM (
        SELECT s.id, s.member_id, s.plan_id, s.total_paise, s.discount_paise, s.start_date,
               s.created_at, (s.created_at AT TIME ZONE b.timezone)::date AS sold_on
          FROM member_subscriptions s
          JOIN gym_branches b ON b.gym_id = s.gym_id AND b.id = s.branch_id
         WHERE s.gym_id = ${scope.gymId}::uuid AND s.cancelled_at IS NULL
           AND s.created_at >= ${bounds.after}::timestamptz
           AND s.created_at < ${bounds.before}::timestamptz
           ${inBranches('s.branch_id', scope.branchIds)}
      ) sold
      LEFT JOIN LATERAL (
        SELECT o.end_date AS prev_end
          FROM member_subscriptions o
         WHERE o.gym_id = ${scope.gymId}::uuid AND o.member_id = sold.member_id
           AND o.cancelled_at IS NULL AND o.start_date < sold.start_date
         ORDER BY o.start_date DESC
         LIMIT 1
      ) prev ON true
     WHERE sold.sold_on BETWEEN ${range.from}::date AND ${range.to}::date`;
}

export interface SalesAggregate {
  period: string;
  saleType: 'NEW' | 'RENEWAL' | 'RETURNING';
  count: number;
  revenuePaise: number;
}

export async function salesByPeriod(
  db: TenantDb,
  scope: ReportScope,
  range: DateRange,
  group: ReportGroup,
  graceDays: number,
): Promise<SalesAggregate[]> {
  const rows = await db.$queryRaw<
    { period: string; sale_type: SalesAggregate['saleType']; count: number; revenue: bigint }[]
  >`
    SELECT ${bucketSql(group, 'c.sold_on')} AS period, c.sale_type, count(*)::int AS count,
           sum(c.total_paise)::bigint AS revenue
      FROM (${classifiedSales(scope, range, graceDays)}) c
     GROUP BY 1, 2`;
  return rows.map((r) => ({
    period: r.period,
    saleType: r.sale_type,
    count: r.count,
    revenuePaise: num(r.revenue),
  }));
}

export interface PlanSalesRow {
  planId: string;
  name: string;
  status: string;
  count: number;
  newCount: number;
  renewalCount: number;
  returningCount: number;
  revenuePaise: number;
  discountPaise: number;
}

/** Subscriptions sold in the range per plan (current plan name). */
export async function salesByPlan(
  db: TenantDb,
  scope: ReportScope,
  range: DateRange,
  graceDays: number,
): Promise<PlanSalesRow[]> {
  const rows = await db.$queryRaw<
    {
      plan_id: string;
      name: string;
      status: string;
      count: number;
      new_count: number;
      renewal_count: number;
      returning_count: number;
      revenue: bigint;
      discount: bigint;
    }[]
  >`
    SELECT c.plan_id, mp.name, mp.status::text AS status, count(*)::int AS count,
           count(*) FILTER (WHERE c.sale_type = 'NEW')::int AS new_count,
           count(*) FILTER (WHERE c.sale_type = 'RENEWAL')::int AS renewal_count,
           count(*) FILTER (WHERE c.sale_type = 'RETURNING')::int AS returning_count,
           sum(c.total_paise)::bigint AS revenue, sum(c.discount_paise)::bigint AS discount
      FROM (${classifiedSales(scope, range, graceDays)}) c
      JOIN membership_plans mp ON mp.gym_id = ${scope.gymId}::uuid AND mp.id = c.plan_id
     GROUP BY c.plan_id, mp.name, mp.status
     ORDER BY revenue DESC, mp.name`;
  return rows.map((r) => ({
    planId: r.plan_id,
    name: r.name,
    status: r.status,
    count: r.count,
    newCount: r.new_count,
    renewalCount: r.renewal_count,
    returningCount: r.returning_count,
    revenuePaise: num(r.revenue),
    discountPaise: num(r.discount),
  }));
}

export interface PackageSalesRow {
  packageId: string;
  name: string;
  status: string;
  count: number;
  sessions: number;
  revenuePaise: number;
  discountPaise: number;
}

/** PT packages sold in the range (sale date in the selling branch's time zone). */
export async function salesByPtPackage(
  db: TenantDb,
  scope: ReportScope,
  range: DateRange,
): Promise<PackageSalesRow[]> {
  const bounds = createdBounds(range);
  const rows = await db.$queryRaw<
    {
      package_id: string;
      name: string;
      status: string;
      count: number;
      sessions: number;
      revenue: bigint;
      discount: bigint;
    }[]
  >`
    SELECT c.package_id, pk.name, pk.status::text AS status, count(*)::int AS count,
           sum(c.sessions_total)::int AS sessions,
           sum(c.total_paise)::bigint AS revenue, sum(c.discount_paise)::bigint AS discount
      FROM pt_credits c
      JOIN gym_branches b ON b.gym_id = c.gym_id AND b.id = c.branch_id
      JOIN pt_packages pk ON pk.gym_id = c.gym_id AND pk.id = c.package_id
     WHERE c.gym_id = ${scope.gymId}::uuid AND c.source = 'PACKAGE' AND c.cancelled_at IS NULL
       AND c.created_at >= ${bounds.after}::timestamptz
       AND c.created_at < ${bounds.before}::timestamptz
       AND (c.created_at AT TIME ZONE b.timezone)::date
           BETWEEN ${range.from}::date AND ${range.to}::date
       ${inBranches('c.branch_id', scope.branchIds)}
     GROUP BY c.package_id, pk.name, pk.status
     ORDER BY revenue DESC, pk.name`;
  return rows.map((r) => ({
    packageId: r.package_id,
    name: r.name,
    status: r.status,
    count: r.count,
    sessions: r.sessions,
    revenuePaise: num(r.revenue),
    discountPaise: num(r.discount),
  }));
}

export interface ExpiryAggregate {
  period: string;
  expired: number;
  renewed: number;
  churned: number;
  pending: number;
}

/**
 * Subscriptions that ended in the range (non-cancelled, end date before today), by period of
 * their end date. RENEWED: the member's next non-cancelled subscription (any branch) starts at
 * most `graceDays` days after this one's last day (a gap of up to graceDays days). Otherwise
 * CHURNED once that chance has passed (no renewal could start by today), else PENDING.
 */
export async function expiriesByPeriod(
  db: TenantDb,
  scope: ReportScope,
  range: DateRange,
  group: ReportGroup,
  graceDays: number,
  today: CalendarDate,
): Promise<ExpiryAggregate[]> {
  const lastEnded = addDays(today, -1);
  const to = range.to < lastEnded ? range.to : lastEnded;
  if (to < range.from) return [];
  const renewBy = Prisma.sql`w.end_date + 1 + ${graceDays}::int`;
  const rows = await db.$queryRaw<
    { period: string; expired: number; renewed: number; churned: number; pending: number }[]
  >`
    SELECT ${bucketSql(group, 'w.end_date')} AS period, count(*)::int AS expired,
           count(*) FILTER (WHERE w.next_start <= ${renewBy})::int AS renewed,
           count(*) FILTER (WHERE (w.next_start IS NULL OR w.next_start > ${renewBy})
                              AND ${renewBy} < ${today}::date)::int AS churned,
           count(*) FILTER (WHERE (w.next_start IS NULL OR w.next_start > ${renewBy})
                              AND ${renewBy} >= ${today}::date)::int AS pending
      FROM (
        -- Every live subscription still running at the range start, with the start of the
        -- member's next one (any branch). Live subscriptions never overlap, so the next by start
        -- date is the only candidate renewal.
        SELECT s.end_date, s.branch_id,
               lead(s.start_date) OVER (PARTITION BY s.member_id ORDER BY s.start_date)
                 AS next_start
          FROM member_subscriptions s
         WHERE s.gym_id = ${scope.gymId}::uuid AND s.cancelled_at IS NULL
           AND s.end_date >= ${range.from}::date
      ) w
     WHERE w.end_date <= ${to}::date
       ${inBranches('w.branch_id', scope.branchIds)}
     GROUP BY 1`;
  return rows.map((r) => ({ ...r }));
}

/**
 * Members with a running (non-cancelled, frozen or not) subscription on each given day.
 *
 * A member's live subscriptions never overlap (exclusion constraint
 * member_subscriptions_no_overlap_excl), so counting subscriptions counts members. That allows
 * one pass: +1 on each subscription's first day in the window, -1 the day after its last, and a
 * running sum per day (instead of one join per day: ~30 ms rather than ~3 s for a year of a
 * 10,000-member gym).
 */
export async function activeMembersOn(
  db: TenantDb,
  scope: ReportScope,
  days: CalendarDate[],
): Promise<Map<CalendarDate, number>> {
  if (days.length === 0) return new Map();
  const sorted = [...days].sort();
  const first = sorted[0] as CalendarDate;
  const last = sorted[sorted.length - 1] as CalendarDate;
  const rows = await db.$queryRaw<{ day: string; active: number }[]>`
    WITH subs AS (
      SELECT s.start_date, s.end_date
        FROM member_subscriptions s
       WHERE s.gym_id = ${scope.gymId}::uuid AND s.cancelled_at IS NULL
         AND s.start_date <= ${last}::date AND s.end_date >= ${first}::date
         ${inBranches('s.branch_id', scope.branchIds)}
    ), events AS (
      SELECT greatest(start_date, ${first}::date) AS day, 1 AS delta FROM subs
      UNION ALL
      SELECT end_date + 1, -1 FROM subs WHERE end_date < ${last}::date
    ), daily AS (
      SELECT day, sum(delta) AS delta FROM events GROUP BY day
    )
    SELECT to_char(g.day, 'YYYY-MM-DD') AS day,
           (sum(COALESCE(daily.delta, 0)) OVER (ORDER BY g.day))::int AS active
      FROM generate_series(${first}::date, ${last}::date, interval '1 day') AS g(day)
      LEFT JOIN daily ON daily.day = g.day::date`;
  const wanted = new Set(days);
  return new Map(rows.filter((r) => wanted.has(r.day)).map((r) => [r.day, r.active]));
}

export interface MembershipSnapshot {
  running: number;
  frozen: number;
  expiringSoon: number;
}

/**
 * Today's membership numbers: members with a running subscription, those of them frozen today,
 * and members whose subscription ends within `soonDays` days with nothing after it.
 */
export async function membershipSnapshot(
  db: TenantDb,
  scope: ReportScope,
  today: CalendarDate,
  soonDays: number,
): Promise<MembershipSnapshot> {
  const lastSoon = addDays(today, soonDays - 1);
  const rows = await db.$queryRaw<{ running: number; frozen: number; expiring: number }[]>`
    SELECT count(DISTINCT s.member_id)::int AS running,
           count(DISTINCT s.member_id) FILTER (WHERE EXISTS (
             SELECT 1 FROM subscription_freezes f
              WHERE f.gym_id = s.gym_id AND f.subscription_id = s.id
                AND f.start_date <= ${today}::date AND f.end_date >= ${today}::date))::int AS frozen,
           count(DISTINCT s.member_id) FILTER (
             WHERE s.end_date <= ${lastSoon}::date AND NOT EXISTS (
               SELECT 1 FROM member_subscriptions n
                WHERE n.gym_id = s.gym_id AND n.member_id = s.member_id
                  AND n.cancelled_at IS NULL AND n.id <> s.id AND n.end_date > s.end_date))::int
             AS expiring
      FROM member_subscriptions s
     WHERE s.gym_id = ${scope.gymId}::uuid AND s.cancelled_at IS NULL
       AND s.start_date <= ${today}::date AND s.end_date >= ${today}::date
       ${inBranches('s.branch_id', scope.branchIds)}`;
  const row = rows[0];
  return { running: row?.running ?? 0, frozen: row?.frozen ?? 0, expiringSoon: row?.expiring ?? 0 };
}

export interface InactiveMemberRow {
  memberId: string;
  memberNumber: number;
  fullName: string;
  phone: string;
  homeBranchId: string;
  planName: string;
  endDate: Date;
  lastVisitOn: Date | null;
}

/**
 * Members (active records, at their home branch) with a running, not frozen, subscription who
 * have not checked in since `cutoff` (or never) and joined on or before it. Longest absent first.
 */
export async function inactiveMembers(
  db: TenantDb,
  scope: ReportScope,
  today: CalendarDate,
  cutoff: CalendarDate,
  page: { skip: number; take: number },
): Promise<{ items: InactiveMemberRow[]; total: number }> {
  const base = Prisma.sql`
    WITH running AS (
      SELECT DISTINCT ON (s.member_id) s.member_id, s.plan_name, s.end_date
        FROM member_subscriptions s
       WHERE s.gym_id = ${scope.gymId}::uuid AND s.cancelled_at IS NULL
         AND s.start_date <= ${today}::date AND s.end_date >= ${today}::date
         AND NOT EXISTS (
           SELECT 1 FROM subscription_freezes f
            WHERE f.gym_id = s.gym_id AND f.subscription_id = s.id
              AND f.start_date <= ${today}::date AND f.end_date >= ${today}::date)
       ORDER BY s.member_id, s.end_date DESC
    ), candidates AS (
      SELECT m.id, m.member_number, m.full_name, m.phone, m.home_branch_id, r.plan_name,
             r.end_date, lv.last_visit
        FROM running r
        JOIN members m ON m.gym_id = ${scope.gymId}::uuid AND m.id = r.member_id
        LEFT JOIN LATERAL (
          SELECT max(c.visit_date) AS last_visit
            FROM check_ins c
           WHERE c.gym_id = ${scope.gymId}::uuid AND c.member_id = m.id AND c.voided_at IS NULL
        ) lv ON true
       WHERE m.status = 'ACTIVE' AND m.joined_on <= ${cutoff}::date
         AND (lv.last_visit IS NULL OR lv.last_visit <= ${cutoff}::date)
         ${inBranches('m.home_branch_id', scope.branchIds)}
    )`;
  const items = await db.$queryRaw<
    {
      id: string;
      member_number: number;
      full_name: string;
      phone: string;
      home_branch_id: string;
      plan_name: string;
      end_date: Date;
      last_visit: Date | null;
    }[]
  >`${base}
    SELECT * FROM candidates
     ORDER BY last_visit NULLS FIRST, member_number
     LIMIT ${page.take} OFFSET ${page.skip}`;
  const counted = await db.$queryRaw<{ total: number }[]>`${base}
    SELECT count(*)::int AS total FROM candidates`;
  return {
    items: items.map((r) => ({
      memberId: r.id,
      memberNumber: r.member_number,
      fullName: r.full_name,
      phone: r.phone,
      homeBranchId: r.home_branch_id,
      planName: r.plan_name,
      endDate: r.end_date,
      lastVisitOn: r.last_visit,
    })),
    total: counted[0]?.total ?? 0,
  };
}

// ----- Attendance -------------------------------------------------------------------------------

export interface VisitTotals {
  visits: number;
  members: number;
  qr: number;
  desk: number;
  overrides: number;
}

export async function visitTotals(
  db: TenantDb,
  scope: ReportScope,
  range: DateRange,
): Promise<VisitTotals> {
  const rows = await db.$queryRaw<VisitTotals[]>`
    SELECT count(*)::int AS visits, count(DISTINCT c.member_id)::int AS members,
           count(*) FILTER (WHERE c.method = 'QR')::int AS qr,
           count(*) FILTER (WHERE c.method = 'DESK')::int AS desk,
           count(*) FILTER (WHERE c.override_code IS NOT NULL)::int AS overrides
      FROM check_ins c
     WHERE c.gym_id = ${scope.gymId}::uuid AND c.voided_at IS NULL
       AND c.visit_date BETWEEN ${range.from}::date AND ${range.to}::date
       ${inBranches('c.branch_id', scope.branchIds)}`;
  return rows[0] ?? { visits: 0, members: 0, qr: 0, desk: 0, overrides: 0 };
}

export interface HeatmapCell {
  weekday: number;
  hour: number;
  visits: number;
}

/** Check-ins by ISO weekday and local hour (each branch's own time zone). */
export async function visitHeatmap(
  db: TenantDb,
  scope: ReportScope,
  range: DateRange,
): Promise<HeatmapCell[]> {
  return db.$queryRaw<HeatmapCell[]>`
    SELECT extract(isodow FROM c.visit_date)::int AS weekday,
           extract(hour FROM c.checked_in_at AT TIME ZONE b.timezone)::int AS hour,
           count(*)::int AS visits
      FROM check_ins c
      JOIN gym_branches b ON b.gym_id = c.gym_id AND b.id = c.branch_id
     WHERE c.gym_id = ${scope.gymId}::uuid AND c.voided_at IS NULL
       AND c.visit_date BETWEEN ${range.from}::date AND ${range.to}::date
       ${inBranches('c.branch_id', scope.branchIds)}
     GROUP BY 1, 2
     ORDER BY 1, 2`;
}

export interface VisitSummary {
  periods: { period: string; visits: number; members: number }[];
  branches: Map<string, { visits: number; members: number }>;
  totals: VisitTotals;
}

/**
 * Live check-ins and distinct members per period, per branch and in total, in one scan
 * (GROUPING SETS) instead of three.
 */
export async function visitSummary(
  db: TenantDb,
  scope: ReportScope,
  range: DateRange,
  group: ReportGroup,
): Promise<VisitSummary> {
  const rows = await db.$queryRaw<
    (VisitTotals & { period: string | null; branch_id: string | null; level: number })[]
  >`
    SELECT ${bucketSql(group, 'c.visit_date')} AS period, c.branch_id,
           GROUPING(${bucketSql(group, 'c.visit_date')}, c.branch_id)::int AS level,
           count(*)::int AS visits, count(DISTINCT c.member_id)::int AS members,
           count(*) FILTER (WHERE c.method = 'QR')::int AS qr,
           count(*) FILTER (WHERE c.method = 'DESK')::int AS desk,
           count(*) FILTER (WHERE c.override_code IS NOT NULL)::int AS overrides
      FROM check_ins c
     WHERE c.gym_id = ${scope.gymId}::uuid AND c.voided_at IS NULL
       AND c.visit_date BETWEEN ${range.from}::date AND ${range.to}::date
       ${inBranches('c.branch_id', scope.branchIds)}
     GROUP BY GROUPING SETS ((${bucketSql(group, 'c.visit_date')}), (c.branch_id), ())`;
  // GROUPING(): 1 = grouped by period, 2 = by branch, 3 = the grand total.
  const total = rows.find((r) => r.level === 3);
  return {
    periods: rows
      .filter((r) => r.level === 1 && r.period !== null)
      .map((r) => ({ period: r.period ?? '', visits: r.visits, members: r.members })),
    branches: new Map(
      rows
        .filter((r) => r.level === 2 && r.branch_id !== null)
        .map((r) => [r.branch_id ?? '', { visits: r.visits, members: r.members }]),
    ),
    totals: total
      ? {
          visits: total.visits,
          members: total.members,
          qr: total.qr,
          desk: total.desk,
          overrides: total.overrides,
        }
      : { visits: 0, members: 0, qr: 0, desk: 0, overrides: 0 },
  };
}

// ----- Trainers ---------------------------------------------------------------------------------

export interface TrainerSessionAggregate {
  sessions: number;
  clients: number;
  voided: number;
  commissionPaise: number;
}

/** PT sessions per trainer in the range (branch = the PT credit's branch). */
export async function sessionsByTrainer(
  db: TenantDb,
  scope: ReportScope,
  range: DateRange,
): Promise<Map<string, TrainerSessionAggregate>> {
  const rows = await db.$queryRaw<
    {
      trainer_staff_id: string;
      sessions: number;
      clients: number;
      voided: number;
      commission: bigint;
    }[]
  >`
    SELECT ps.trainer_staff_id,
           count(*) FILTER (WHERE ps.voided_at IS NULL)::int AS sessions,
           count(DISTINCT ps.member_id) FILTER (WHERE ps.voided_at IS NULL)::int AS clients,
           count(*) FILTER (WHERE ps.voided_at IS NOT NULL)::int AS voided,
           COALESCE(sum(ps.commission_paise) FILTER (WHERE ps.voided_at IS NULL), 0)::bigint
             AS commission
      FROM pt_sessions ps
      JOIN pt_credits cr ON cr.gym_id = ps.gym_id AND cr.id = ps.credit_id
     WHERE ps.gym_id = ${scope.gymId}::uuid
       AND ps.session_date BETWEEN ${range.from}::date AND ${range.to}::date
       ${inBranches('cr.branch_id', scope.branchIds)}
     GROUP BY 1`;
  return new Map(
    rows.map((r) => [
      r.trainer_staff_id,
      {
        sessions: r.sessions,
        clients: r.clients,
        voided: r.voided,
        commissionPaise: num(r.commission),
      },
    ]),
  );
}

/** Live PT sessions in the range (dashboard). */
export async function countSessions(
  db: TenantDb,
  scope: ReportScope,
  range: DateRange,
): Promise<number> {
  const rows = await db.$queryRaw<{ sessions: number }[]>`
    SELECT count(*)::int AS sessions
      FROM pt_sessions ps
      JOIN pt_credits cr ON cr.gym_id = ps.gym_id AND cr.id = ps.credit_id
     WHERE ps.gym_id = ${scope.gymId}::uuid AND ps.voided_at IS NULL
       AND ps.session_date BETWEEN ${range.from}::date AND ${range.to}::date
       ${inBranches('cr.branch_id', scope.branchIds)}`;
  return rows[0]?.sessions ?? 0;
}

/** Active member records assigned to each trainer (at the members' home branches). */
export async function assignedMembersByTrainer(
  db: TenantDb,
  scope: ReportScope,
): Promise<Map<string, number>> {
  const rows = await db.$queryRaw<{ staff_id: string; count: number }[]>`
    SELECT m.assigned_trainer_staff_id AS staff_id, count(*)::int AS count
      FROM members m
     WHERE m.gym_id = ${scope.gymId}::uuid AND m.status = 'ACTIVE'
       AND m.assigned_trainer_staff_id IS NOT NULL
       ${inBranches('m.home_branch_id', scope.branchIds)}
     GROUP BY 1`;
  return new Map(rows.map((r) => [r.staff_id, r.count]));
}

/** Staff who are (or were) trainers, with their branch restriction. */
export function listTrainerStaff(db: TenantDb, gymId: string) {
  return db.gymStaff.findMany({
    where: { gymId },
    select: {
      id: true,
      role: true,
      status: true,
      user: { select: { fullName: true } },
      trainerProfile: { select: { staffId: true } },
      branchAccess: { select: { branchId: true } },
    },
    orderBy: { createdAt: 'asc' },
  });
}

/** The gym's branches (names for breakdowns, time zones for "today"), oldest first. */
export function listBranches(db: TenantDb, gymId: string) {
  return db.gymBranch.findMany({
    where: { gymId },
    select: { id: true, name: true, timezone: true },
    orderBy: { createdAt: 'asc' },
  });
}
