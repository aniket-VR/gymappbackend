import { Router } from 'express';
import { env } from '../../config/env.js';
import { authenticate } from '../../middlewares/authenticate.js';
import { createRateLimiter } from '../../middlewares/rateLimiter.js';
import { validate } from '../../middlewares/validate.js';
import * as authController from './auth.controller.js';
import {
  changePasswordBodySchema,
  forgotPasswordBodySchema,
  loginBodySchema,
  refreshTokenBodySchema,
  registerBodySchema,
  resetPasswordBodySchema,
  verifyEmailBodySchema,
} from './auth.validation.js';

// Counts only FAILED requests per IP, so a busy gym front desk sharing one IP is not blocked by
// successful logins, while password guessing is slowed to a crawl.
const failedAttemptLimiter = createRateLimiter('auth-failed', {
  limit: env.AUTH_RATE_LIMIT_MAX,
  skipSuccessfulRequests: true,
});

// Counts EVERY request, because these endpoints always succeed and each one sends an email.
const emailLimiter = createRateLimiter('auth-email', { limit: env.EMAIL_RATE_LIMIT_MAX });

export const authRouter = Router();

authRouter.post(
  '/register',
  failedAttemptLimiter,
  validate({ body: registerBodySchema }),
  authController.register,
);
authRouter.post(
  '/login',
  failedAttemptLimiter,
  validate({ body: loginBodySchema }),
  authController.login,
);
authRouter.post(
  '/refresh',
  failedAttemptLimiter,
  validate({ body: refreshTokenBodySchema }),
  authController.refresh,
);
authRouter.post('/logout', validate({ body: refreshTokenBodySchema }), authController.logout);
authRouter.post('/logout-all', authenticate, authController.logoutAll);
authRouter.post(
  '/change-password',
  failedAttemptLimiter,
  authenticate,
  validate({ body: changePasswordBodySchema }),
  authController.changePassword,
);
authRouter.post(
  '/forgot-password',
  emailLimiter,
  validate({ body: forgotPasswordBodySchema }),
  authController.forgotPassword,
);
authRouter.post(
  '/reset-password',
  failedAttemptLimiter,
  validate({ body: resetPasswordBodySchema }),
  authController.resetPassword,
);
authRouter.post(
  '/verify-email',
  failedAttemptLimiter,
  validate({ body: verifyEmailBodySchema }),
  authController.verifyEmail,
);
authRouter.post(
  '/resend-verification',
  emailLimiter,
  authenticate,
  authController.resendVerification,
);
