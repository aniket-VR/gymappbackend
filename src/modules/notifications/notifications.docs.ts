import type { OpenAPIRegistry, RouteConfig } from '@asteasolutions/zod-to-openapi';
import { bearerAuth, errorResponses } from '../../utils/openapi.js';
import { z } from '../../utils/zod.js';
import {
  gymNotificationListResponseSchema,
  myNotificationListResponseSchema,
  myNotificationResponseSchema,
  preferencesResponseSchema,
  readAllResponseSchema,
  settingsResponseSchema,
} from './notifications.types.js';
import {
  gymNotificationsQuerySchema,
  myNotificationsQuerySchema,
  notificationParamsSchema,
  preferencesBodySchema,
  registerDeviceBodySchema,
  unregisterDeviceBodySchema,
  updateSettingsBodySchema,
} from './notifications.validation.js';

const json = <T>(schema: T) => ({ content: { 'application/json': { schema } } });
const gymParams = z.object({ gymId: z.uuid() });
const me = '/api/v1/users/me/notifications';

export function registerNotificationsDocs(registry: OpenAPIRegistry): void {
  const gym: RouteConfig[] = [
    {
      method: 'get',
      path: '/api/v1/gyms/{gymId}/notification-settings',
      summary: "The gym's notification switches · permission notifications:manage",
      description: 'Defaults until first saved. Receipts always send.',
      request: { params: gymParams },
      responses: {
        200: { description: 'Settings.', ...json(settingsResponseSchema) },
        ...errorResponses(401, 403, 404),
      },
    },
    {
      method: 'patch',
      path: '/api/v1/gyms/{gymId}/notification-settings',
      summary: 'Change notification switches · permission notifications:manage',
      description:
        'Partial update. Gym-wide: branch-restricted callers get `403 BRANCH_RESTRICTED`.',
      request: { params: gymParams, body: json(updateSettingsBodySchema) },
      responses: {
        200: { description: 'Updated.', ...json(settingsResponseSchema) },
        ...errorResponses(400, 401, 403, 404),
      },
    },
    {
      method: 'get',
      path: '/api/v1/gyms/{gymId}/notifications',
      summary:
        'Notifications sent to members, with delivery status · permission notifications:manage',
      description:
        "Newest first, for members within the caller's branches (staff digests are not listed).",
      request: { params: gymParams, query: gymNotificationsQuerySchema },
      responses: {
        200: { description: 'Notifications page.', ...json(gymNotificationListResponseSchema) },
        ...errorResponses(400, 401, 403, 404),
      },
    },
  ];

  const mine: RouteConfig[] = [
    {
      method: 'get',
      path: me,
      summary: 'My inbox, newest first · signed-in user',
      description: 'From every gym I am a member or staff of. `meta.unreadCount` is for the badge.',
      request: { query: myNotificationsQuerySchema },
      responses: {
        200: { description: 'Inbox page.', ...json(myNotificationListResponseSchema) },
        ...errorResponses(400, 401),
      },
    },
    {
      method: 'post',
      path: `${me}/{notificationId}/read`,
      summary: 'Mark one read · signed-in user',
      description: "Idempotent. `404 NOTIFICATION_NOT_FOUND` for anyone else's.",
      request: { params: notificationParamsSchema },
      responses: {
        200: { description: 'Marked.', ...json(myNotificationResponseSchema) },
        ...errorResponses(400, 401, 404),
      },
    },
    {
      method: 'post',
      path: `${me}/read-all`,
      summary: 'Mark all read · signed-in user',
      responses: {
        200: { description: 'Marked.', ...json(readAllResponseSchema) },
        ...errorResponses(401),
      },
    },
    {
      method: 'get',
      path: `${me}/preferences`,
      summary: 'My email and push opt-outs · signed-in user',
      responses: {
        200: { description: 'Preferences.', ...json(preferencesResponseSchema) },
        ...errorResponses(401),
      },
    },
    {
      method: 'patch',
      path: `${me}/preferences`,
      summary: 'Turn reminder emails or push on or off · signed-in user',
      description: 'The inbox always keeps a copy. Receipts and account emails always send.',
      request: { body: json(preferencesBodySchema) },
      responses: {
        200: { description: 'Updated.', ...json(preferencesResponseSchema) },
        ...errorResponses(400, 401),
      },
    },
    {
      method: 'post',
      path: `${me}/push-devices`,
      summary: 'Register this app install for push · signed-in user',
      description:
        'Call after sign-in and whenever FCM issues a new token. A token belongs to the last ' +
        'user who registered it; each user keeps their 10 most recent installs.',
      request: { body: json(registerDeviceBodySchema) },
      responses: { 204: { description: 'Registered.' }, ...errorResponses(400, 401) },
    },
    {
      method: 'post',
      path: `${me}/push-devices/unregister`,
      summary: 'Stop push to this install (call on sign-out) · signed-in user',
      request: { body: json(unregisterDeviceBodySchema) },
      responses: { 204: { description: 'Removed.' }, ...errorResponses(400, 401) },
    },
  ];

  const tagged: [RouteConfig[], string][] = [
    [gym, 'Notifications'],
    [mine, 'Member app'],
  ];
  for (const [routes, tag] of tagged) {
    for (const route of routes) {
      registry.registerPath({ ...route, tags: [tag], security: bearerAuth });
    }
  }
}
