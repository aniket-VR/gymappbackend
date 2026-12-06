import { prisma } from '../../config/database.js';
import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { withPlatformContext, withSystemTenant } from '../../config/tenancy.js';
import { addDays, type CalendarDate, fromCalendarDate } from '../../utils/dates.js';
import { Outbox } from '../notifications/notifications.outbox.js';
import { localHourIn, reminderWindowOpen } from '../notifications/notifications.rules.js';
import * as templates from '../notifications/notifications.templates.js';
import { issueInvoiceIn } from './billing.admin.service.js';
import { type Entitlement, loadEntitlement, platformToday } from './billing.entitlement.js';
import * as repository from './billing.repository.js';
import { billingAlert, renewalDue } from './billing.rules.js';
import { notifyOwners } from './billing.service.js';

// The worker's daily billing run (inside the hourly reminders job, from BILLING_HOUR on in the
// platform time zone; every step is idempotent, so later runs the same day change nothing):
//   1. renewal invoices for gyms whose paid access ends within PLATFORM_RENEWAL_NOTICE_DAYS
//   2. alerts to owners: trial / access ending, grace started, read-only tomorrow, read-only

/** Local hour (platform time zone) from which the daily billing run starts. */
export const BILLING_HOUR = 9;

interface Gym {
  id: string;
  name: string;
}

/**
 * Issues the next period's invoice on the same tier and cycle as the last paid one. Skipped when
 * the gym already has an open invoice or an open tier-change request (an administrator answers
 * that), when the tier was archived, or when an administrator voided this renewal before.
 */
async function issueRenewal(
  gym: Gym,
  entitlement: Entitlement,
  today: CalendarDate,
): Promise<boolean> {
  if (!entitlement.invoiceId || !entitlement.accessEndsOn) return false;
  const lastInvoiceId = entitlement.invoiceId;
  const start = addDays(entitlement.accessEndsOn, 1);
  const outbox = new Outbox();
  const issued = await withPlatformContext(async (db) => {
    await repository.lockGymBilling(db, gym.id);
    if (await repository.findOpenInvoice(db, gym.id)) return false;
    if (await repository.findOpenRequest(db, gym.id)) return false;
    const previous = await db.platformInvoice.findFirst({
      where: { gymId: gym.id, autoRenewal: true, periodStart: fromCalendarDate(start) },
      select: { id: true },
    });
    if (previous) return false;
    const last = await repository.findInvoice(db, lastInvoiceId);
    if (!last) return false;
    const plan = await repository.findPlan(last.planId, db);
    if (plan?.status !== 'ACTIVE') {
      logger.warn({ gymId: gym.id, planId: last.planId }, 'Renewal skipped: plan is archived');
      return false;
    }
    await issueInvoiceIn(
      db,
      outbox,
      gym.id,
      {
        planId: last.planId,
        billingCycle: last.billingCycle,
        periodStart: start,
        discountPaise: 0,
        autoRenewal: true,
      },
      null,
      today,
    );
    return true;
  });
  outbox.flush();
  if (issued)
    logger.info({ audit: true, gymId: gym.id, periodStart: start }, 'Renewal invoice issued');
  return issued;
}

async function sendAlert(gym: Gym, entitlement: Entitlement, today: CalendarDate): Promise<void> {
  const alert = billingAlert(entitlement, today);
  if (!alert) return;
  const outbox = new Outbox();
  await withSystemTenant(gym.id, (db) =>
    notifyOwners(
      db,
      outbox,
      gym.id,
      templates.platformBillingAlert({
        gymId: gym.id,
        gymName: gym.name,
        kind: alert.kind,
        planName: entitlement.plan.name,
        accessEndsOn: alert.accessEndsOn,
        graceEndsOn: alert.graceEndsOn,
        daysLeft: alert.daysLeft,
      }),
      alert.dedupeKey,
    ),
  );
  outbox.flush();
}

/** One gym's billing for today. */
export async function runGymBilling(gym: Gym, today: CalendarDate): Promise<void> {
  const entitlement = await withSystemTenant(gym.id, (db) => loadEntitlement(db, gym.id, today));
  if (
    renewalDue(entitlement, entitlement.invoiceId !== null, today, env.PLATFORM_RENEWAL_NOTICE_DAYS)
  ) {
    await issueRenewal(gym, entitlement, today);
  }
  await sendAlert(gym, entitlement, today);
}

/** Every active gym's billing run. One gym's failure does not stop the others. */
export async function runBillingJobs(now: Date = new Date()): Promise<void> {
  if (!reminderWindowOpen(localHourIn(env.PLATFORM_TIMEZONE, now), BILLING_HOUR)) return;
  const today = platformToday(now);
  // gyms has no RLS: the platform-level list of tenants.
  const gyms = await prisma.gym.findMany({
    where: { status: 'ACTIVE' },
    select: { id: true, name: true },
  });
  for (const gym of gyms) {
    try {
      await runGymBilling(gym, today);
    } catch (err) {
      logger.error({ err, gymId: gym.id }, 'Platform billing run failed for a gym');
    }
  }
}
