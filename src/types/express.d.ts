import type { AuthContext } from '../middlewares/authenticate.js';

declare module 'express-serve-static-core' {
  interface Request {
    /** Set by the `authenticate` middleware. Read it with `getAuth(req)`. */
    auth?: AuthContext;
  }
}
