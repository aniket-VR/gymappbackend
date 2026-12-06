import { Router } from 'express';
import { authenticate } from '../../middlewares/authenticate.js';
import { requireGymPermission } from '../../middlewares/requireGymPermission.js';
import { validate } from '../../middlewares/validate.js';
import * as controller from './notifications.controller.js';
import {
  gymNotificationsQuerySchema,
  myNotificationsQuerySchema,
  notificationParamsSchema,
  preferencesBodySchema,
  registerDeviceBodySchema,
  unregisterDeviceBodySchema,
  updateSettingsBodySchema,
} from './notifications.validation.js';

/** Mounted at /gyms/:gymId/notification-settings (behind authenticate). */
export const notificationSettingsRouter = Router({ mergeParams: true });

notificationSettingsRouter.get(
  '/',
  requireGymPermission('notifications:manage'),
  controller.getSettings,
);
notificationSettingsRouter.patch(
  '/',
  requireGymPermission('notifications:manage'),
  validate({ body: updateSettingsBodySchema }),
  controller.updateSettings,
);

/** Mounted at /gyms/:gymId/notifications. */
export const gymNotificationsRouter = Router({ mergeParams: true });

gymNotificationsRouter.get(
  '/',
  requireGymPermission('notifications:manage'),
  validate({ query: gymNotificationsQuerySchema }),
  controller.listGymNotifications,
);

/** Mounted at /users/me/notifications: anyone signed in (members and staff). */
export const myNotificationsRouter = Router();

myNotificationsRouter.use(authenticate);
myNotificationsRouter.get(
  '/',
  validate({ query: myNotificationsQuerySchema }),
  controller.listMyNotifications,
);
// Fixed paths before /:notificationId.
myNotificationsRouter.post('/read-all', controller.markAllRead);
myNotificationsRouter.get('/preferences', controller.getPreferences);
myNotificationsRouter.patch(
  '/preferences',
  validate({ body: preferencesBodySchema }),
  controller.updatePreferences,
);
myNotificationsRouter.post(
  '/push-devices',
  validate({ body: registerDeviceBodySchema }),
  controller.registerDevice,
);
myNotificationsRouter.post(
  '/push-devices/unregister',
  validate({ body: unregisterDeviceBodySchema }),
  controller.unregisterDevice,
);
myNotificationsRouter.post(
  '/:notificationId/read',
  validate({ params: notificationParamsSchema }),
  controller.markRead,
);
