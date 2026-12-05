import { PASSWORD_MAX_BYTES, PASSWORD_MIN_LENGTH } from '../../utils/password.js';
import { z } from '../../utils/zod.js';

// Field rules shared by the users and auth modules. They mirror the CHECK constraints in the
// Phase 2 migration, so invalid data is rejected with a clear 400 before reaching the database.

export const emailField = z
  .string()
  .trim()
  .toLowerCase()
  .max(254)
  .pipe(z.email('must be a valid email address'))
  .openapi({ example: 'owner@example.com' });

export const passwordField = z
  .string()
  .min(PASSWORD_MIN_LENGTH, `must be at least ${PASSWORD_MIN_LENGTH} characters`)
  .refine(
    (value) => Buffer.byteLength(value, 'utf8') <= PASSWORD_MAX_BYTES,
    `must be at most ${PASSWORD_MAX_BYTES} bytes`,
  )
  .refine((value) => value.trim().length > 0, 'must not be blank')
  .openapi({ example: 'correct-horse-battery', format: 'password' });

export const fullNameField = z
  .string()
  .trim()
  .min(1, 'is required')
  .max(100)
  .openapi({ example: 'Asha Patil' });

export const phoneField = z
  .string()
  .trim()
  .regex(/^\+[1-9][0-9]{7,14}$/, 'must be in E.164 format, e.g. +919876543210')
  .openapi({ example: '+919876543210' });

export const updateMeBodySchema = z
  .object({
    fullName: fullNameField.optional(),
    phone: phoneField.nullable().optional().openapi({ description: 'null removes the phone.' }),
  })
  .strict()
  .refine((body) => Object.keys(body).length > 0, 'at least one field is required')
  .openapi('UpdateMeRequest');

export type UpdateMeBody = z.infer<typeof updateMeBodySchema>;
