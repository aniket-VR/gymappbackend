import { Router } from 'express';
import { authenticate } from '../../middlewares/authenticate.js';
import { validate } from '../../middlewares/validate.js';
import * as usersController from './users.controller.js';
import { updateMeBodySchema } from './users.validation.js';

export const usersRouter = Router();

// Every users route requires a signed-in caller.
usersRouter.use(authenticate);

usersRouter.get('/me', usersController.getMe);
usersRouter.patch('/me', validate({ body: updateMeBodySchema }), usersController.updateMe);
