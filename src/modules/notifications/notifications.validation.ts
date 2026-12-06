import { paginationQuery } from '../../utils/pagination.js';
import { z } from '../../utils/zod.js';

export const notificationTypeSchema = z
  .enum([
    'PAYMENT_RECEIPT',
    'REFUND_RECEIPT',
    'PT_SESSION_LOGGED',
    'PT_SESSION_VOIDED',
    'CHECK_IN',
    'MEMBERSHIP_EXPIRING',
    'MEMBERSHIP_EXPIRED',
    'PAYMENT_DUE',
    'STAFF_DIGEST',
    'PLATFORM_INVOICE',
    'PLATFORM_PAYMENT',
    'PLATFORM_BILLING_ALERT',
    'LEAD_RECEIVED',
  ])
  .openapi('NotificationType');
export const staffDigestSchema = z
  .enum(['OFF', 'DAILY', 'WEEKLY'])
  .openapi('StaffDigestFrequency', { description: 'WEEKLY: Mondays.' });

export const updateSettingsBodySchema = z
  .object({
    expiryReminders: z.boolean(),
    expiryReminderDays: z
      .array(z.number().int().min(1).max(60))
      .min(1)
      .max(5)
      .refine((days) => new Set(days).size === days.length, 'days must not repeat')
      .openapi({ example: [7, 1], description: 'Days before the end date.' }),
    expiredNotice: z.boolean().openapi({ description: 'The day after a membership ends.' }),
    duesReminders: z.boolean(),
    duesReminderIntervalDays: z.number().int().min(1).max(60).openapi({
      description: 'Remind every this many days after the sale while money is due.',
    }),
    ptActivity: z.boolean().openapi({ description: 'PT sessions logged or voided.' }),
    checkInNotice: z
      .boolean()
      .openapi({ description: 'Tell members when staff check them in at the desk.' }),
    staffDigest: staffDigestSchema,
    reminderHour: z.number().int().min(0).max(23).openapi({
      example: 9,
      description: "Local hour (each branch's time zone) reminders and digests go out.",
    }),
  })
  .partial()
  .strict()
  .refine((body) => Object.keys(body).length > 0, 'at least one field is required')
  .openapi('UpdateNotificationSettingsRequest');

export const gymNotificationsQuerySchema = z
  .object({
    memberId: z.uuid().optional(),
    type: notificationTypeSchema.optional(),
    ...paginationQuery,
  })
  .strict();

export const myNotificationsQuerySchema = z
  .object({
    unreadOnly: z
      .enum(['true', 'false'])
      .default('false')
      .transform((v) => v === 'true'),
    ...paginationQuery,
  })
  .strict();

export const notificationParamsSchema = z.object({ notificationId: z.uuid() });

export const preferencesBodySchema = z
  .object({
    notifyEmail: z.boolean().openapi({ description: 'Reminder and activity emails.' }),
    notifyPush: z.boolean().openapi({ description: 'Reminder and activity push messages.' }),
  })
  .partial()
  .strict()
  .refine((body) => Object.keys(body).length > 0, 'at least one field is required')
  .openapi('UpdateNotificationPreferencesRequest');

const tokenField = z
  .string()
  .trim()
  .min(20)
  .max(512)
  .regex(/^[A-Za-z0-9_:\-.]+$/, 'not an FCM registration token')
  .openapi({ description: 'FCM registration token of this app install.' });

export const registerDeviceBodySchema = z
  .object({ token: tokenField, platform: z.enum(['ANDROID', 'IOS', 'WEB']) })
  .strict()
  .openapi('RegisterPushDeviceRequest');

export const unregisterDeviceBodySchema = z
  .object({ token: tokenField })
  .strict()
  .openapi('UnregisterPushDeviceRequest');

export type UpdateSettingsBody = z.infer<typeof updateSettingsBodySchema>;
export type GymNotificationsQuery = z.infer<typeof gymNotificationsQuerySchema>;
export type MyNotificationsQuery = z.infer<typeof myNotificationsQuerySchema>;
export type PreferencesBody = z.infer<typeof preferencesBodySchema>;
export type RegisterDeviceBody = z.infer<typeof registerDeviceBodySchema>;
export type UnregisterDeviceBody = z.infer<typeof unregisterDeviceBodySchema>;
