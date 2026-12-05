import type { AuthContext } from '../middlewares/authenticate.js';
import type { TenantContext } from '../middlewares/requireGymPermission.js';

declare module 'express-serve-static-core' {
  interface Request {
    /** Set by the `authenticate` middleware. Read it with `getAuth(req)`. */
    auth?: AuthContext;
    /** Set by `requireGymPermission`. Read it with `getTenant(req)`. */
    tenant?: TenantContext;
  }
}
