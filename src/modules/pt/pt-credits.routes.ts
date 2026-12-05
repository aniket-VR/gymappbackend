import { Router } from 'express';
import { requireGymPermission } from '../../middlewares/requireGymPermission.js';
import { validate } from '../../middlewares/validate.js';
import { cancelBodySchema } from '../subscriptions/subscriptions.validation.js';
import * as controller from './pt-credits.controller.js';
import {
  creditParamsSchema,
  logSessionBodySchema,
  sessionParamsSchema,
  trainerBodySchema,
  voidSessionBodySchema,
} from './pt-credits.validation.js';

/**
 * Mounted at /gyms/:gymId/pt-credits (behind authenticate). Selling lives under
 * /members/:memberId/pt-credits and /subscriptions/:subscriptionId/pt-credit.
 */
export const ptCreditsRouter = Router({ mergeParams: true });

ptCreditsRouter.get(
  '/:creditId',
  requireGymPermission('members:read'),
  validate({ params: creditParamsSchema }),
  controller.getCredit,
);
ptCreditsRouter.patch(
  '/:creditId',
  requireGymPermission('subscriptions:write'),
  validate({ params: creditParamsSchema, body: trainerBodySchema }),
  controller.changeTrainer,
);
ptCreditsRouter.post(
  '/:creditId/cancel',
  requireGymPermission('subscriptions:cancel'),
  validate({ params: creditParamsSchema, body: cancelBodySchema }),
  controller.cancelCredit,
);
// Any staff role at the route: the service lets the credit's own trainer log, or pt:manage.
ptCreditsRouter.post(
  '/:creditId/sessions',
  requireGymPermission('trainers:read'),
  validate({ params: creditParamsSchema, body: logSessionBodySchema }),
  controller.logSession,
);
ptCreditsRouter.post(
  '/:creditId/sessions/:sessionId/void',
  requireGymPermission('pt:manage'),
  validate({ params: sessionParamsSchema, body: voidSessionBodySchema }),
  controller.voidSession,
);
