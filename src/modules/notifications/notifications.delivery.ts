import { withSystemTenant, withWorkerContext } from '../../config/tenancy.js';
import { prisma } from '../../config/database.js';
import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { mailer } from '../../integrations/mailer.js';
import { push } from '../../integrations/push.js';
import { ESSENTIAL_TYPES, MAX_DELIVERY_ATTEMPTS, retryDelayMs } from './notifications.rules.js';
import { emailText } from './notifications.templates.js';

/** How long a worker holds a delivery while sending it. */
const LOCK_MS = 2 * 60 * 1000;
/** Most app installs one user receives a push on. */
export const MAX_PUSH_DEVICES = 10;

export type DeliveryOutcome = 'SENT' | 'SKIPPED' | 'RETRY' | 'FAILED' | 'NOT_DUE';

type Attempt =
  | { status: 'SENT' }
  | { status: 'SKIPPED'; reason: string }
  | { status: 'RETRY'; reason: string }
  | { status: 'FAILED'; reason: string };

const reasonOf = (err: unknown) =>
  (err instanceof Error ? err.message : String(err)).slice(0, 300) || 'error';

/**
 * Claims a due delivery (atomically: concurrent workers and the sweep never send it twice),
 * with what is needed to send it. Null when it is not pending, not due, or held by another worker.
 */
async function claim(gymId: string, deliveryId: string, now: Date) {
  return withSystemTenant(gymId, async (db) => {
    const claimed = await db.notificationDelivery.updateMany({
      where: {
        id: deliveryId,
        gymId,
        status: 'PENDING',
        nextAttemptAt: { lte: now },
        OR: [{ lockedUntil: null }, { lockedUntil: { lt: now } }],
      },
      data: { attempts: { increment: 1 }, lockedUntil: new Date(now.getTime() + LOCK_MS) },
    });
    if (claimed.count !== 1) return null;
    return db.notificationDelivery.findUniqueOrThrow({
      where: { id: deliveryId },
      include: { notification: true },
    });
  });
}

type Claimed = NonNullable<Awaited<ReturnType<typeof claim>>>;

async function sendEmail(delivery: Claimed): Promise<Attempt> {
  const user = await prisma.user.findUnique({
    where: { id: delivery.userId },
    select: { email: true, emailVerifiedAt: true, status: true },
  });
  if (user?.status !== 'ACTIVE') return { status: 'SKIPPED', reason: 'user not active' };
  if (!user.emailVerifiedAt) return { status: 'SKIPPED', reason: 'email not verified' };
  const n = delivery.notification;
  try {
    await mailer.send({
      to: user.email,
      subject: n.title,
      text: emailText(n, ESSENTIAL_TYPES.includes(n.type)),
    });
    return { status: 'SENT' };
  } catch (err) {
    return { status: 'RETRY', reason: reasonOf(err) };
  }
}

async function sendPush(delivery: Claimed): Promise<Attempt> {
  if (!env.fcm && env.isProduction) return { status: 'SKIPPED', reason: 'push not configured' };
  // push_devices is per user (no RLS); filter by the recipient explicitly.
  const devices = await prisma.pushDevice.findMany({
    where: { userId: delivery.userId },
    orderBy: { lastSeenAt: 'desc' },
    take: MAX_PUSH_DEVICES,
  });
  if (devices.length === 0) return { status: 'SKIPPED', reason: 'no devices' };
  const n = delivery.notification;
  const data: Record<string, string> = {
    ...(n.data as Record<string, string>),
    notificationId: n.id,
    type: n.type,
  };
  let sent = 0;
  let retry: string | null = null;
  for (const device of devices) {
    try {
      const result = await push.send({ token: device.token, title: n.title, body: n.body, data });
      if (result === 'SENT') sent += 1;
      else if (result === 'INVALID_TOKEN') {
        await prisma.pushDevice.deleteMany({ where: { id: device.id, userId: delivery.userId } });
      } else if (result === 'RETRY') retry = 'push service unavailable';
    } catch (err) {
      retry = reasonOf(err);
    }
  }
  if (sent > 0) return { status: 'SENT' };
  if (retry) return { status: 'RETRY', reason: retry };
  return { status: 'SKIPPED', reason: 'no device accepted the message' };
}

async function record(gymId: string, delivery: Claimed, attempt: Attempt, now: Date) {
  const giveUp = attempt.status === 'RETRY' && delivery.attempts >= MAX_DELIVERY_ATTEMPTS;
  await withSystemTenant(gymId, (db) =>
    db.notificationDelivery.update({
      where: { id: delivery.id },
      data:
        attempt.status === 'SENT'
          ? { status: 'SENT', sentAt: now, lockedUntil: null, lastError: null }
          : attempt.status === 'RETRY' && !giveUp
            ? {
                status: 'PENDING',
                lockedUntil: null,
                lastError: attempt.reason,
                nextAttemptAt: new Date(now.getTime() + retryDelayMs(delivery.attempts)),
              }
            : {
                status: attempt.status === 'SKIPPED' ? 'SKIPPED' : 'FAILED',
                lockedUntil: null,
                lastError: attempt.reason,
              },
    }),
  );
  return giveUp ? 'FAILED' : attempt.status;
}

/**
 * Sends one delivery: claim, send (outside any transaction), record the result. Temporary
 * failures are retried with backoff up to MAX_DELIVERY_ATTEMPTS, then marked FAILED.
 */
export async function deliverOne(
  gymId: string,
  deliveryId: string,
  now: Date = new Date(),
): Promise<DeliveryOutcome> {
  const delivery = await claim(gymId, deliveryId, now);
  if (!delivery) return 'NOT_DUE';
  const attempt =
    delivery.channel === 'EMAIL' ? await sendEmail(delivery) : await sendPush(delivery);
  const outcome = await record(gymId, delivery, attempt, now);
  if (outcome === 'FAILED') {
    logger.warn({ deliveryId, channel: delivery.channel }, 'Notification delivery failed');
  }
  return outcome;
}

/** Pending deliveries that are due, across all gyms (the worker's sweep). */
export function findDueDeliveries(limit: number, now: Date = new Date()) {
  return withWorkerContext((db) =>
    db.notificationDelivery.findMany({
      where: {
        status: 'PENDING',
        nextAttemptAt: { lte: now },
        OR: [{ lockedUntil: null }, { lockedUntil: { lt: now } }],
      },
      select: { id: true, gymId: true, attempts: true },
      orderBy: { nextAttemptAt: 'asc' },
      take: limit,
    }),
  );
}

/** Sends everything due right now, one by one (used by tests and as a no-Redis fallback). */
export async function deliverDue(now: Date = new Date(), limit = 500): Promise<DeliveryOutcome[]> {
  const outcomes: DeliveryOutcome[] = [];
  for (const d of await findDueDeliveries(limit, now)) {
    outcomes.push(await deliverOne(d.gymId, d.id, now));
  }
  return outcomes;
}
