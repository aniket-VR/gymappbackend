import { Router } from 'express';
import { requireGymPermission } from '../../middlewares/requireGymPermission.js';
import { validate } from '../../middlewares/validate.js';
import * as subscriptionsController from './subscriptions.controller.js';
import {
  cancelBodySchema,
  freezeBodySchema,
  freezeParamsSchema,
  subscriptionParamsSchema,
} from './subscriptions.validation.js';

/**
 * Mounted at /gyms/:gymId/subscriptions (behind authenticate). Selling and listing live under
 * /gyms/:gymId/members/:memberId/subscriptions.
 */
export const subscriptionsRouter = Router({ mergeParams: true });

subscriptionsRouter.get(
  '/:subscriptionId',
  requireGymPermission('members:read'),
  validate({ params: subscriptionParamsSchema }),
  subscriptionsController.getSubscription,
);
subscriptionsRouter.post(
  '/:subscriptionId/cancel',
  requireGymPermission('subscriptions:cancel'),
  validate({ params: subscriptionParamsSchema, body: cancelBodySchema }),
  subscriptionsController.cancelSubscription,
);
subscriptionsRouter.post(
  '/:subscriptionId/freezes',
  requireGymPermission('subscriptions:write'),
  validate({ params: subscriptionParamsSchema, body: freezeBodySchema }),
  subscriptionsController.freezeSubscription,
);
subscriptionsRouter.delete(
  '/:subscriptionId/freezes/:freezeId',
  requireGymPermission('subscriptions:write'),
  validate({ params: freezeParamsSchema }),
  subscriptionsController.endFreeze,
);
