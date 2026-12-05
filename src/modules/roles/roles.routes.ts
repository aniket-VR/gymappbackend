import { Router } from 'express';
import { authenticate } from '../../middlewares/authenticate.js';
import { describeRoles } from './roles.types.js';

/** Static role catalogue, so dashboards can show and hide actions without hardcoding rules. */
export const rolesRouter = Router();

rolesRouter.get('/', authenticate, (_req, res) => {
  res.json({ data: describeRoles() });
});
