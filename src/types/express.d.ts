import type { AuthContext } from '../middlewares/authenticate.js';
import type { TenantContext } from '../middlewares/requireGymPermission.js';
import type { Entitlement } from '../modules/billing/billing.entitlement.js';

declare module 'express-serve-static-core' {
  interface Request {
    /** Set by the `authenticate` middleware. Read it with `getAuth(req)`. */
    auth?: AuthContext;
    /** Set by `requireGymPermission`. Read it with `getTenant(req)`. */
    tenant?: TenantContext;
    /** Set by `requireGymPermission`: the gym's platform subscription. Read it with `getEntitlement(req)`. */
    entitlement?: Entitlement;
  }
}
