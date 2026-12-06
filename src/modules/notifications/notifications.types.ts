import type { Prisma } from '../../generated/prisma/client.js';
import { paginationMetaSchema } from '../../utils/pagination.js';
import { z } from '../../utils/zod.js';
import type { SettingsValues } from './notifications.repository.js';
import { notificationTypeSchema, staffDigestSchema } from './notifications.validation.js';

export const settingsSchema = z
  .object({
    expiryReminders: z.boolean(),
    expiryReminderDays: z.array(z.number().int()),
    expiredNotice: z.boolean(),
    duesReminders: z.boolean(),
    duesReminderIntervalDays: z.number().int(),
    ptActivity: z.boolean(),
    checkInNotice: z.boolean(),
    staffDigest: staffDigestSchema,
    reminderHour: z.number().int(),
  })
  .openapi('NotificationSettings');
export type SettingsData = z.infer<typeof settingsSchema>;

export const toSettingsData = (s: SettingsValues): SettingsData => ({
  expiryReminders: s.expiryReminders,
  expiryReminderDays: s.expiryReminderDays,
  expiredNotice: s.expiredNotice,
  duesReminders: s.duesReminders,
  duesReminderIntervalDays: s.duesReminderIntervalDays,
  ptActivity: s.ptActivity,
  checkInNotice: s.checkInNotice,
  staffDigest: s.staffDigest,
  reminderHour: s.reminderHour,
});

const dataField = z
  .record(z.string(), z.string())
  .openapi({ description: 'Ids to open the right screen (paymentId, subscriptionId...).' });

export const myNotificationSchema = z
  .object({
    id: z.uuid(),
    gymId: z.uuid(),
    gymName: z.string(),
    type: notificationTypeSchema,
    title: z.string(),
    body: z.string(),
    data: dataField,
    readAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
  })
  .openapi('MyNotification');
export type MyNotificationData = z.infer<typeof myNotificationSchema>;

export const myNotificationInclude = { gym: { select: { name: true } } } as const;
type MyNotificationRow = Prisma.NotificationGetPayload<{ include: typeof myNotificationInclude }>;

const asData = (value: Prisma.JsonValue): Record<string, string> =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(
        Object.entries(value).filter((e): e is [string, string] => typeof e[1] === 'string'),
      )
    : {};

export const toMyNotificationData = (n: MyNotificationRow): MyNotificationData => ({
  id: n.id,
  gymId: n.gymId,
  gymName: n.gym.name,
  type: n.type,
  title: n.title,
  body: n.body,
  data: asData(n.data),
  readAt: n.readAt?.toISOString() ?? null,
  createdAt: n.createdAt.toISOString(),
});

const deliverySchema = z.object({
  channel: z.enum(['EMAIL', 'PUSH']),
  status: z.enum(['PENDING', 'SENT', 'FAILED', 'SKIPPED']),
  attempts: z.number().int(),
  lastError: z.string().nullable(),
  sentAt: z.iso.datetime().nullable(),
});

export const gymNotificationSchema = z
  .object({
    id: z.uuid(),
    type: notificationTypeSchema,
    title: z.string(),
    body: z.string(),
    member: z
      .object({ id: z.uuid(), fullName: z.string(), memberNumber: z.number().int() })
      .nullable(),
    readAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
    deliveries: z.array(deliverySchema).openapi({
      description: 'Email and push. The in-app inbox entry is the notification itself.',
    }),
  })
  .openapi('GymNotification');
export type GymNotificationData = z.infer<typeof gymNotificationSchema>;

export const gymNotificationInclude = {
  member: { select: { id: true, fullName: true, memberNumber: true } },
  deliveries: {
    select: { channel: true, status: true, attempts: true, lastError: true, sentAt: true },
    orderBy: { channel: 'asc' },
  },
} as const satisfies Prisma.NotificationInclude;
type GymNotificationRow = Prisma.NotificationGetPayload<{
  include: typeof gymNotificationInclude;
}>;

export const toGymNotificationData = (n: GymNotificationRow): GymNotificationData => ({
  id: n.id,
  type: n.type,
  title: n.title,
  body: n.body,
  member: n.member,
  readAt: n.readAt?.toISOString() ?? null,
  createdAt: n.createdAt.toISOString(),
  deliveries: n.deliveries.map((d) => ({ ...d, sentAt: d.sentAt?.toISOString() ?? null })),
});

export const preferencesSchema = z
  .object({ notifyEmail: z.boolean(), notifyPush: z.boolean() })
  .openapi('NotificationPreferences', {
    description: 'Opt-outs for reminders and activity. Receipts and account emails always send.',
  });
export type PreferencesData = z.infer<typeof preferencesSchema>;

export const settingsResponseSchema = z
  .object({ data: settingsSchema })
  .openapi('NotificationSettingsResponse');
export const gymNotificationListResponseSchema = z
  .object({ data: z.array(gymNotificationSchema), meta: paginationMetaSchema })
  .openapi('GymNotificationListResponse');
export const myNotificationListResponseSchema = z
  .object({
    data: z.array(myNotificationSchema),
    meta: paginationMetaSchema.extend({ unreadCount: z.number().int() }),
  })
  .openapi('MyNotificationListResponse');
export const myNotificationResponseSchema = z
  .object({ data: myNotificationSchema })
  .openapi('MyNotificationResponse');
export const readAllResponseSchema = z
  .object({ data: z.object({ marked: z.number().int() }) })
  .openapi('MarkAllReadResponse');
export const preferencesResponseSchema = z
  .object({ data: preferencesSchema })
  .openapi('NotificationPreferencesResponse');
