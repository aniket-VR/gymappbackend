import { z } from '../../utils/zod.js';
import { emailField, fullNameField, passwordField, phoneField } from '../users/users.validation.js';
import { OPAQUE_TOKEN_PATTERN } from './auth.tokens.js';

const clientTypeField = z.enum(['web', 'mobile']).openapi({
  description:
    '`web` (React dashboards): the refresh token is set as an httpOnly cookie and omitted from ' +
    'the body; the request must come from an allowed Origin. `mobile` (Flutter app): the ' +
    'refresh token is returned in the body.',
  example: 'mobile',
});

// Login accepts any non-empty password up to a sane cap. The password policy applies only when a
// password is set, so a policy change never locks out existing users.
const anyPasswordField = z.string().min(1, 'is required').max(1024);

const opaqueTokenField = z
  .string()
  .regex(OPAQUE_TOKEN_PATTERN, 'is not a valid token')
  .openapi({ example: 'q3Jm0d8Yk1Zr6pVx2TnUoB4wH9cLsE7aFgKiMjNbQyR' });

export const registerBodySchema = z
  .object({
    email: emailField,
    password: passwordField,
    fullName: fullNameField,
    phone: phoneField.optional(),
    clientType: clientTypeField,
  })
  .strict()
  .openapi('RegisterRequest');

export const loginBodySchema = z
  .object({
    email: emailField,
    password: anyPasswordField,
    clientType: clientTypeField,
  })
  .strict()
  .openapi('LoginRequest');

// Mobile sends the refresh token in the body; web sends no body and relies on the cookie.
export const refreshTokenBodySchema = z
  .object({
    refreshToken: opaqueTokenField.optional().openapi({
      description: 'Mobile clients only. Web clients send the cookie instead.',
    }),
  })
  .strict()
  .default({})
  .openapi('RefreshTokenRequest');

export const changePasswordBodySchema = z
  .object({
    currentPassword: anyPasswordField,
    newPassword: passwordField,
    clientType: clientTypeField,
  })
  .strict()
  .refine((body) => body.currentPassword !== body.newPassword, {
    path: ['newPassword'],
    message: 'must differ from the current password',
  })
  .openapi('ChangePasswordRequest');

export const forgotPasswordBodySchema = z
  .object({ email: emailField })
  .strict()
  .openapi('ForgotPasswordRequest');

export const resetPasswordBodySchema = z
  .object({ token: opaqueTokenField, newPassword: passwordField })
  .strict()
  .openapi('ResetPasswordRequest');

export const verifyEmailBodySchema = z
  .object({ token: opaqueTokenField })
  .strict()
  .openapi('VerifyEmailRequest');

export type RegisterBody = z.infer<typeof registerBodySchema>;
export type LoginBody = z.infer<typeof loginBodySchema>;
export type RefreshTokenBody = z.infer<typeof refreshTokenBodySchema>;
export type ChangePasswordBody = z.infer<typeof changePasswordBodySchema>;
export type ForgotPasswordBody = z.infer<typeof forgotPasswordBodySchema>;
export type ResetPasswordBody = z.infer<typeof resetPasswordBodySchema>;
export type VerifyEmailBody = z.infer<typeof verifyEmailBodySchema>;
export type ClientTypeInput = z.infer<typeof clientTypeField>;
