import { Router } from 'express';
import { authenticate } from '../../middlewares/authenticate.js';
import { validate } from '../../middlewares/validate.js';
import { listMyCheckInsQuerySchema, selfCheckInBodySchema } from './attendance.validation.js';
import * as controller from './my-check-ins.controller.js';

/** Mounted at /users/me/check-ins: the member app. Any signed-in user; no gym role needed. */
export const myCheckInsRouter = Router();

myCheckInsRouter.use(authenticate);
myCheckInsRouter.post('/', validate({ body: selfCheckInBodySchema }), controller.selfCheckIn);
myCheckInsRouter.get(
  '/',
  validate({ query: listMyCheckInsQuerySchema }),
  controller.listMyCheckIns,
);
