import { prisma } from '../../config/database.js';
import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { type TenantDb, withSystemTenant } from '../../config/tenancy.js';
import type { TenantContext } from '../../middlewares/requireGymPermission.js';
import {
  addDays,
  type CalendarDate,
  dateString,
  daysBetween,
  fromCalendarDate,
  todayIn,
} from '../../utils/dates.js';
import { loadEntitlement, platformToday } from '../billing/billing.entitlement.js';
import { monthOf, monthStart } from '../expenses/expenses.rules.js';
import { listDues } from '../payments/payments.service.js';
import { getPayroll } from '../payroll/payroll.service.js';
import { hasPermission } from '../roles/roles.permissions.js';
import { Outbox } from './notifications.outbox.js';
import { loadSettings, type SettingsValues } from './notifications.repository.js';
import {
  digestDue,
  duesPeriod,
  expiringEndDates,
  localHourIn,
  reminderWindowOpen,
} from './notifications.rules.js';
import * as templates from './notifications.templates.js';

// Scheduled notifications. The worker runs runReminders() every hour; each gym's branches send
// from their local reminder hour on. Every notification has a dedupe key, so reruns (the next
// hour, a restarted worker) never send one twice, and a run missed at the reminder hour is caught
// up later the same day.

interface Gym {
  id: string;
  name: string;
}
interface Branch {
  id: string;
  timezone: string;
}

/** Live subscriptions, to tell whether a member has renewed past a given end date. */
const liveSubscriptionsOfMember = {
  member: {
    select: {
      id: true,
      userId: true,
      homeBranchId: true,
      subscriptions: { where: { cancelledAt: null }, select: { id: true, endDate: true } },
    },
  },
} as const;

const renewedAfter = (
  sub: { id: string; endDate: Date },
  others: { id: string; endDate: Date }[],
): boolean => others.some((o) => o.id !== sub.id && o.endDate > sub.endDate);

async function expiryReminders(
  db: TenantDb,
  outbox: Outbox,
  gym: Gym,
  branch: Branch,
  settings: SettingsValues,
  today: CalendarDate,
): Promise<void> {
  const ending = settings.expiryReminders
    ? expiringEndDates(today, settings.expiryReminderDays)
    : [];
  const ended = settings.expiredNotice ? [addDays(today, -1)] : [];
  if (ending.length + ended.length === 0) return;
  const subs = await db.memberSubscription.findMany({
    where: {
      gymId: gym.id,
      branchId: branch.id,
      cancelledAt: null,
      endDate: { in: [...ending, ...ended].map(fromCalendarDate) },
      member: { userId: { not: null }, status: 'ACTIVE' },
    },
    include: liveSubscriptionsOfMember,
  });
  for (const sub of subs) {
    if (renewedAfter(sub, sub.member.subscriptions)) continue;
    const endDate = dateString(sub.endDate);
    const expired = endDate < today;
    const daysLeft = expired ? 0 : daysBetween(today, endDate);
    const content = expired
      ? templates.membershipExpired({
          gymId: gym.id,
          gymName: gym.name,
          subscriptionId: sub.id,
          planName: sub.planName,
          endDate,
        })
      : templates.membershipExpiring({
          gymId: gym.id,
          gymName: gym.name,
          subscriptionId: sub.id,
          planName: sub.planName,
          endDate,
          daysLeft,
        });
    await outbox.notifyMember(db, {
      gymId: gym.id,
      memberId: sub.memberId,
      content,
      dedupeKey: expired
        ? `expired:${sub.id}:${endDate}`
        : `expiring:${sub.id}:${endDate}:${daysLeft}`,
    });
  }
}

async function duesReminders(
  db: TenantDb,
  outbox: Outbox,
  gym: Gym,
  branch: Branch,
  settings: SettingsValues,
  today: CalendarDate,
): Promise<void> {
  if (!settings.duesReminders) return;
  const interval = settings.duesReminderIntervalDays;
  const linked = { userId: { not: null }, status: 'ACTIVE' as const };
  const subs = await db.memberSubscription.findMany({
    where: {
      gymId: gym.id,
      branchId: branch.id,
      cancelledAt: null,
      amountPaidPaise: { lt: db.memberSubscription.fields.totalPaise },
      member: linked,
    },
    select: {
      id: true,
      memberId: true,
      planName: true,
      totalPaise: true,
      amountPaidPaise: true,
      createdAt: true,
    },
  });
  const credits = await db.ptCredit.findMany({
    where: {
      gymId: gym.id,
      branchId: branch.id,
      cancelledAt: null,
      OR: [{ subscriptionId: null }, { subscription: { cancelledAt: null } }],
      amountPaidPaise: { lt: db.ptCredit.fields.totalPaise },
      member: linked,
    },
    select: {
      id: true,
      memberId: true,
      name: true,
      totalPaise: true,
      amountPaidPaise: true,
      createdAt: true,
    },
  });
  const sales = [
    ...subs.map((s) => ({ type: 'SUBSCRIPTION' as const, name: s.planName, ...s })),
    ...credits.map((c) => ({ type: 'PT_CREDIT' as const, ...c })),
  ];
  for (const sale of sales) {
    const period = duesPeriod(todayIn(branch.timezone, sale.createdAt), today, interval);
    if (period === null) continue;
    await outbox.notifyMember(db, {
      gymId: gym.id,
      memberId: sale.memberId,
      content: templates.paymentDue({
        gymId: gym.id,
        gymName: gym.name,
        saleType: sale.type,
        saleId: sale.id,
        saleName: sale.name,
        amountDuePaise: sale.totalPaise - sale.amountPaidPaise,
      }),
      dedupeKey: `dues:${sale.type}:${sale.id}:${period}`,
    });
  }
}

/** What one owner or manager should know, within their branches and permissions. */
async function digestFigures(
  ctx: TenantContext,
  today: CalendarDate,
): Promise<templates.DigestFigures> {
  const subs = await withSystemTenant(ctx.gymId, (db) =>
    db.memberSubscription.findMany({
      where: {
        gymId: ctx.gymId,
        cancelledAt: null,
        endDate: { gte: fromCalendarDate(today), lte: fromCalendarDate(addDays(today, 7)) },
        member: {
          status: 'ACTIVE',
          ...(ctx.branchIds ? { homeBranchId: { in: ctx.branchIds } } : {}),
        },
      },
      include: liveSubscriptionsOfMember,
    }),
  );
  const dues = await listDues(ctx, { page: 1, pageSize: 1 });
  let unpaidSalaries: templates.DigestFigures['unpaidSalaries'] = null;
  if (hasPermission(ctx.role, 'payroll:manage')) {
    const month = monthOf(addDays(monthStart(monthOf(today)), -1));
    const unpaid = (await getPayroll(ctx, month)).data.filter((r) => r.duePaise > 0);
    unpaidSalaries = {
      month,
      count: unpaid.length,
      duePaise: unpaid.reduce((sum, r) => sum + r.duePaise, 0),
    };
  }
  return {
    expiringCount: subs.filter((s) => !renewedAfter(s, s.member.subscriptions)).length,
    dueCount: dues.meta.total,
    duePaise: dues.meta.totalDuePaise,
    unpaidSalaries,
  };
}

async function staffDigests(
  gym: Gym,
  settings: SettingsValues,
  today: CalendarDate,
): Promise<number> {
  if (!digestDue(settings.staffDigest, today)) return 0;
  const staff = await withSystemTenant(gym.id, (db) =>
    db.gymStaff.findMany({
      where: { gymId: gym.id, status: 'ACTIVE', role: { in: ['OWNER', 'MANAGER'] } },
      include: { branchAccess: { select: { branchId: true } } },
    }),
  );
  let sent = 0;
  for (const s of staff) {
    const dedupeKey = `digest:${today}`;
    const already = await withSystemTenant(gym.id, (db) =>
      db.notification.findFirst({
        where: { gymId: gym.id, userId: s.userId, dedupeKey },
        select: { id: true },
      }),
    );
    if (already) continue;
    const ctx: TenantContext = {
      gymId: gym.id,
      userId: s.userId,
      staffId: s.id,
      role: s.role,
      branchIds: s.branchAccess.length > 0 ? s.branchAccess.map((b) => b.branchId) : null,
    };
    const figures = await digestFigures(ctx, today);
    const outbox = new Outbox();
    const created = await withSystemTenant(gym.id, (db) =>
      outbox.notify(db, {
        gymId: gym.id,
        userId: s.userId,
        content: templates.staffDigest({ gymId: gym.id, gymName: gym.name, date: today, figures }),
        dedupeKey,
      }),
    );
    outbox.flush();
    if (created) sent += 1;
  }
  return sent;
}

/** One gym's reminders and digests for the current hour. */
export async function runGymReminders(gym: Gym, now: Date): Promise<void> {
  const { settings, branches, readOnly } = await withSystemTenant(gym.id, async (db) => ({
    settings: await loadSettings(db, gym.id),
    branches: await db.gymBranch.findMany({
      where: { gymId: gym.id, isActive: true },
      select: { id: true, timezone: true },
      orderBy: { createdAt: 'asc' },
    }),
    // A read-only gym (platform subscription lapsed) sends no reminders or digests.
    readOnly: (await loadEntitlement(db, gym.id, platformToday(now))).readOnly,
  }));
  const open = readOnly
    ? []
    : branches.filter((b) =>
        reminderWindowOpen(localHourIn(b.timezone, now), settings.reminderHour),
      );
  for (const branch of open) {
    const today = todayIn(branch.timezone, now);
    const outbox = new Outbox();
    await withSystemTenant(gym.id, async (db) => {
      await expiryReminders(db, outbox, gym, branch, settings, today);
      await duesReminders(db, outbox, gym, branch, settings, today);
    });
    outbox.flush();
  }
  // Digests follow the gym's first branch's clock.
  const main = branches[0];
  if (main && open.includes(main)) {
    await staffDigests(gym, settings, todayIn(main.timezone, now));
  }
  // Retention: old inbox entries (and their deliveries) go.
  const cutoff = new Date(now.getTime() - env.NOTIFICATION_RETENTION_DAYS * 86_400_000);
  await withSystemTenant(gym.id, (db) =>
    db.notification.deleteMany({ where: { gymId: gym.id, createdAt: { lt: cutoff } } }),
  );
}

/** Every active gym's reminders. One gym's failure does not stop the others. */
export async function runReminders(now: Date = new Date()): Promise<void> {
  // gyms has no RLS: the platform-level list of tenants.
  const gyms = await prisma.gym.findMany({
    where: { status: 'ACTIVE' },
    select: { id: true, name: true },
  });
  for (const gym of gyms) {
    try {
      await runGymReminders(gym, now);
    } catch (err) {
      logger.error({ err, gymId: gym.id }, 'Notification reminders failed for a gym');
    }
  }
}
