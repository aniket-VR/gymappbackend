import { Router } from 'express';
import { requireGymPermission } from '../../middlewares/requireGymPermission.js';
import { validate } from '../../middlewares/validate.js';
import * as ptCreditsController from '../pt/pt-credits.controller.js';
import { listCreditsQuerySchema, sellPtPackageBodySchema } from '../pt/pt-credits.validation.js';
import * as subscriptionsController from '../subscriptions/subscriptions.controller.js';
import {
  listSubscriptionsQuerySchema,
  sellSubscriptionBodySchema,
} from '../subscriptions/subscriptions.validation.js';
import * as membersController from './members.controller.js';
import {
  assignTrainerBodySchema,
  createMemberBodySchema,
  listMembersQuerySchema,
  memberParamsSchema,
  updateMemberBodySchema,
} from './members.validation.js';

/** Mounted at /gyms/:gymId/members (behind authenticate). Members are archived, never deleted. */
export const membersRouter = Router({ mergeParams: true });

membersRouter.get(
  '/',
  requireGymPermission('members:read'),
  validate({ query: listMembersQuerySchema }),
  membersController.listMembers,
);
membersRouter.post(
  '/',
  requireGymPermission('members:write'),
  validate({ body: createMemberBodySchema }),
  membersController.createMember,
);
membersRouter.get(
  '/:memberId',
  requireGymPermission('members:read'),
  validate({ params: memberParamsSchema }),
  membersController.getMember,
);
membersRouter.patch(
  '/:memberId',
  requireGymPermission('members:write'),
  validate({ params: memberParamsSchema, body: updateMemberBodySchema }),
  membersController.updateMember,
);
membersRouter.post(
  '/:memberId/account-link',
  requireGymPermission('members:write'),
  validate({ params: memberParamsSchema }),
  membersController.linkAccount,
);
membersRouter.delete(
  '/:memberId/account-link',
  requireGymPermission('members:write'),
  validate({ params: memberParamsSchema }),
  membersController.unlinkAccount,
);

// A member's subscriptions: listing and selling (renewing) are member-scoped.
membersRouter.get(
  '/:memberId/subscriptions',
  requireGymPermission('members:read'),
  validate({ params: memberParamsSchema, query: listSubscriptionsQuerySchema }),
  subscriptionsController.listMemberSubscriptions,
);
membersRouter.post(
  '/:memberId/subscriptions',
  requireGymPermission('subscriptions:write'),
  validate({ params: memberParamsSchema, body: sellSubscriptionBodySchema }),
  subscriptionsController.sellSubscription,
);
membersRouter.put(
  '/:memberId/assigned-trainer',
  requireGymPermission('members:write'),
  validate({ params: memberParamsSchema, body: assignTrainerBodySchema }),
  membersController.setAssignedTrainer,
);

// A member's PT credits: listing and selling PT packages.
membersRouter.get(
  '/:memberId/pt-credits',
  requireGymPermission('members:read'),
  validate({ params: memberParamsSchema, query: listCreditsQuerySchema }),
  ptCreditsController.listMemberCredits,
);
membersRouter.post(
  '/:memberId/pt-credits',
  requireGymPermission('subscriptions:write'),
  validate({ params: memberParamsSchema, body: sellPtPackageBodySchema }),
  ptCreditsController.sellPtPackage,
);
