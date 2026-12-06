import { prisma } from '../../config/database.js';
import { withTenant, withUserContext } from '../../config/tenancy.js';
import type { Prisma } from '../../generated/prisma/client.js';
import type { TenantContext } from '../../middlewares/requireGymPermission.js';
import { ForbiddenError, NotFoundError } from '../../utils/errors.js';
import { type PaginationMeta, toSkipTake } from '../../utils/pagination.js';
import { MAX_PUSH_DEVICES } from './notifications.delivery.js';
import * as repository from './notifications.repository.js';
import {
  type GymNotificationData,
  gymNotificationInclude,
  myNotificationInclude,
  type MyNotificationData,
  type PreferencesData,
  type SettingsData,
  toGymNotificationData,
  toMyNotificationData,
  toSettingsData,
} from './notifications.types.js';
import type {
  GymNotificationsQuery,
  MyNotificationsQuery,
  PreferencesBody,
  RegisterDeviceBody,
  UnregisterDeviceBody,
  UpdateSettingsBody,
} from './notifications.validation.js';

const notificationNotFound = () =>
  new NotFoundError('Notification not found', 'NOTIFICATION_NOT_FOUND');

// ----- Gym settings (notifications:manage) ------------------------------------------------------

export async function getSettings(tenant: TenantContext): Promise<SettingsData> {
  return toSettingsData(
    await withTenant(tenant, (db) => repository.loadSettings(db, tenant.gymId)),
  );
}

/** Partial update. Gym-wide, so branch-restricted managers cannot change it. */
export async function updateSettings(
  tenant: TenantContext,
  input: UpdateSettingsBody,
): Promise<SettingsData> {
  if (tenant.branchIds !== null) {
    throw new ForbiddenError(
      'Notification settings apply to every branch; ask someone with access to all branches',
      'BRANCH_RESTRICTED',
    );
  }
  return withTenant(tenant, async (db) => {
    const current = await repository.loadSettings(db, tenant.gymId);
    const next: repository.SettingsValues = {
      expiryReminders: input.expiryReminders ?? current.expiryReminders,
      expiryReminderDays: input.expiryReminderDays ?? current.expiryReminderDays,
      expiredNotice: input.expiredNotice ?? current.expiredNotice,
      duesReminders: input.duesReminders ?? current.duesReminders,
      duesReminderIntervalDays: input.duesReminderIntervalDays ?? current.duesReminderIntervalDays,
      ptActivity: input.ptActivity ?? current.ptActivity,
      checkInNotice: input.checkInNotice ?? current.checkInNotice,
      staffDigest: input.staffDigest ?? current.staffDigest,
      reminderHour: input.reminderHour ?? current.reminderHour,
    };
    return toSettingsData(await repository.saveSettings(db, tenant.gymId, next, tenant.userId));
  });
}

// ----- The gym's notification log (notifications:manage) ----------------------------------------

/**
 * What was sent to members, with delivery status (support: "did I get my receipt?"). Only
 * members within the caller's branches; staff digests are the recipient's own business.
 */
export async function listGymNotifications(
  tenant: TenantContext,
  query: GymNotificationsQuery,
): Promise<{ data: GymNotificationData[]; meta: PaginationMeta }> {
  const where: Prisma.NotificationWhereInput = {
    gymId: tenant.gymId,
    memberId: query.memberId ?? { not: null },
    type: query.type ?? { not: 'STAFF_DIGEST' },
    ...(tenant.branchIds ? { member: { homeBranchId: { in: tenant.branchIds } } } : {}),
  };
  const { items, total } = await withTenant(tenant, async (db) => ({
    items: await db.notification.findMany({
      where,
      include: gymNotificationInclude,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      ...toSkipTake(query),
    }),
    total: await db.notification.count({ where }),
  }));
  return {
    data: items.map(toGymNotificationData),
    meta: { page: query.page, pageSize: query.pageSize, total },
  };
}

// ----- My inbox (any signed-in user; user context) -----------------------------------------------

// The user_self_read / user_self_mark_read policies expose only the user's own rows; the userId
// filters below say the same thing explicitly.

export async function listMyNotifications(
  userId: string,
  query: MyNotificationsQuery,
): Promise<{ data: MyNotificationData[]; meta: PaginationMeta & { unreadCount: number } }> {
  const where = { userId, ...(query.unreadOnly ? { readAt: null } : {}) };
  const { items, total, unreadCount } = await withUserContext(userId, async (db) => ({
    items: await db.notification.findMany({
      where,
      include: myNotificationInclude,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      ...toSkipTake(query),
    }),
    total: await db.notification.count({ where }),
    unreadCount: await db.notification.count({ where: { userId, readAt: null } }),
  }));
  return {
    data: items.map(toMyNotificationData),
    meta: { page: query.page, pageSize: query.pageSize, total, unreadCount },
  };
}

/** Marks one of my notifications read (idempotent). */
export async function markRead(
  userId: string,
  notificationId: string,
): Promise<MyNotificationData> {
  return withUserContext(userId, async (db) => {
    await db.notification.updateMany({
      where: { id: notificationId, userId, readAt: null },
      data: { readAt: new Date() },
    });
    const row = await db.notification.findFirst({
      where: { id: notificationId, userId },
      include: myNotificationInclude,
    });
    if (!row) throw notificationNotFound();
    return toMyNotificationData(row);
  });
}

export async function markAllRead(userId: string): Promise<{ marked: number }> {
  const { count } = await withUserContext(userId, (db) =>
    db.notification.updateMany({ where: { userId, readAt: null }, data: { readAt: new Date() } }),
  );
  return { marked: count };
}

// ----- My preferences and devices (users and push_devices: per user, no RLS) ----------------------

export async function getPreferences(userId: string): Promise<PreferencesData> {
  return prisma.user.findUniqueOrThrow({
    where: { id: userId },
    select: { notifyEmail: true, notifyPush: true },
  });
}

export async function updatePreferences(
  userId: string,
  input: PreferencesBody,
): Promise<PreferencesData> {
  return prisma.user.update({
    where: { id: userId },
    data: {
      ...(input.notifyEmail !== undefined ? { notifyEmail: input.notifyEmail } : {}),
      ...(input.notifyPush !== undefined ? { notifyPush: input.notifyPush } : {}),
    },
    select: { notifyEmail: true, notifyPush: true },
  });
}

/**
 * Registers this app install for push. A token identifies one install, so it moves to whoever
 * signs in on it last. Each user keeps their MAX_PUSH_DEVICES most recent installs.
 */
export async function registerDevice(userId: string, input: RegisterDeviceBody): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const now = new Date();
    await tx.pushDevice.upsert({
      where: { token: input.token },
      create: { userId, token: input.token, platform: input.platform, lastSeenAt: now },
      update: { userId, platform: input.platform, lastSeenAt: now },
    });
    const stale = await tx.pushDevice.findMany({
      where: { userId },
      orderBy: [{ lastSeenAt: 'desc' }, { id: 'desc' }],
      skip: MAX_PUSH_DEVICES,
      select: { id: true },
    });
    if (stale.length > 0) {
      await tx.pushDevice.deleteMany({ where: { userId, id: { in: stale.map((d) => d.id) } } });
    }
  });
}

/** Stops push to this install (sign-out). Only the caller's own registration is removed. */
export async function unregisterDevice(userId: string, input: UnregisterDeviceBody): Promise<void> {
  await prisma.pushDevice.deleteMany({ where: { userId, token: input.token } });
}
