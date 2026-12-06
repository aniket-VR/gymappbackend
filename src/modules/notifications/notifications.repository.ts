import type { TenantDb } from '../../config/tenancy.js';
import type {
  GymNotificationSettings,
  NotificationChannel,
  NotificationType,
  Prisma,
} from '../../generated/prisma/client.js';

// notifications, notification_deliveries and gym_notification_settings are tenant tables:
// TenantDb required, gymId filtered explicitly. push_devices is per user (no RLS).

export type SettingsValues = Omit<
  GymNotificationSettings,
  'gymId' | 'updatedById' | 'createdAt' | 'updatedAt'
>;

export const DEFAULT_SETTINGS: SettingsValues = {
  expiryReminders: true,
  expiryReminderDays: [7, 1],
  expiredNotice: true,
  duesReminders: true,
  duesReminderIntervalDays: 7,
  ptActivity: true,
  checkInNotice: false,
  staffDigest: 'WEEKLY',
  reminderHour: 9,
};

export function findSettings(db: TenantDb, gymId: string) {
  return db.gymNotificationSettings.findUnique({ where: { gymId } });
}

/** The gym's settings, or the defaults when it never saved any. */
export async function loadSettings(db: TenantDb, gymId: string): Promise<SettingsValues> {
  return (await findSettings(db, gymId)) ?? DEFAULT_SETTINGS;
}

export function saveSettings(
  db: TenantDb,
  gymId: string,
  values: SettingsValues,
  updatedById: string,
) {
  return db.gymNotificationSettings.upsert({
    where: { gymId },
    create: { gymId, ...values, updatedById },
    update: { ...values, updatedById },
  });
}

/** Inserts a notification unless one with the same dedupe key exists; returns it or null. */
export async function insertNotification(
  db: TenantDb,
  data: {
    gymId: string;
    userId: string;
    memberId: string | null;
    type: NotificationType;
    title: string;
    body: string;
    data: Prisma.InputJsonObject;
    dedupeKey: string | null;
  },
): Promise<{ id: string } | null> {
  // ON CONFLICT DO NOTHING: a unique violation would abort the surrounding transaction.
  const rows = await db.notification.createManyAndReturn({
    data: [data],
    skipDuplicates: true,
    select: { id: true },
  });
  return rows[0] ?? null;
}

export function insertDeliveries(
  db: TenantDb,
  rows: { gymId: string; notificationId: string; userId: string; channel: NotificationChannel }[],
) {
  return db.notificationDelivery.createManyAndReturn({
    data: rows,
    select: { id: true, gymId: true, attempts: true },
  });
}
