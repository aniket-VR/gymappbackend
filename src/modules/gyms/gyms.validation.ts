import { isValidGstin } from '../../utils/gstin.js';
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

const legalNameField = z.string().trim().min(1).max(200).openapi({
  description: 'Registered business name printed on receipts (defaults to the gym name).',
  example: 'Iron Temple Fitness LLP',
});
const gstinField = z
  .string()
  .trim()
  .toUpperCase()
  .refine(isValidGstin, 'is not a valid GSTIN')
  .openapi({ example: '27AAPFU0939F1ZV', description: 'Printed on receipts.' });
const receiptPrefixField = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9]{1,10}$/, 'must be 1-10 letters or digits')
  .openapi({
    example: 'IT',
    description: 'Receipt numbers look like IT/2026-27/000123. Applies to new receipts only.',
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
    legalName: legalNameField.nullable().optional(),
    gstin: gstinField.nullable().optional(),
    receiptPrefix: receiptPrefixField.optional(),
    pettyCashLimitPaise: z.number().int().min(0).max(10_000_000).optional().openapi({
      description: 'Largest expense the front desk (RECEPTIONIST) may record. 0 disables it.',
      example: 200000,
    }),
  })
  .strict()
  .refine((body) => Object.keys(body).length > 0, 'at least one field is required')
  .openapi('UpdateGymRequest');

export type CreateGymBody = z.infer<typeof createGymBodySchema>;
export type UpdateGymBody = z.infer<typeof updateGymBodySchema>;
