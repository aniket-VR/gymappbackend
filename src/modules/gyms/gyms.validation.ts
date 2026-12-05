import { z } from '../../utils/zod.js';
import { emailField, phoneField } from '../users/users.validation.js';
import { createBranchBodySchema } from './branches.validation.js';

export const slugField = z
  .string()
  .trim()
  .toLowerCase()
  .min(3)
  .max(60)
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'may contain only a-z, 0-9 and single hyphens')
  .openapi({ example: 'iron-temple-pune' });

const gymNameField = z.string().trim().min(1, 'is required').max(120).openapi({
  example: 'Iron Temple Fitness',
});

export const createGymBodySchema = z
  .object({
    name: gymNameField,
    slug: slugField.optional().openapi({ description: 'Generated from the name when omitted.' }),
    email: emailField.optional(),
    phone: phoneField.optional(),
    branch: createBranchBodySchema.openapi({ description: 'Every gym starts with one branch.' }),
  })
  .strict()
  .openapi('CreateGymRequest');

export const updateGymBodySchema = z
  .object({
    name: gymNameField.optional(),
    slug: slugField.optional(),
    email: emailField.nullable().optional(),
    phone: phoneField.nullable().optional(),
  })
  .strict()
  .refine((body) => Object.keys(body).length > 0, 'at least one field is required')
  .openapi('UpdateGymRequest');

export type CreateGymBody = z.infer<typeof createGymBodySchema>;
export type UpdateGymBody = z.infer<typeof updateGymBodySchema>;
