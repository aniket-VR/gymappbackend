import { Router } from 'express';
import { authenticate } from '../../middlewares/authenticate.js';
import { validate } from '../../middlewares/validate.js';
import * as myMembershipsController from './my-memberships.controller.js';
import { myMembershipParamsSchema } from './my-memberships.types.js';

/** Mounted at /users/me/memberships: the member app. Any signed-in user; no gym role needed. */
export const myMembershipsRouter = Router();

myMembershipsRouter.use(authenticate);
myMembershipsRouter.get('/', myMembershipsController.listMyMemberships);
myMembershipsRouter.delete(
  '/:memberId',
  validate({ params: myMembershipParamsSchema }),
  myMembershipsController.unlinkMyMembership,
);
