import { z } from '../../utils/zod.js';
import { phoneField } from '../users/users.validation.js';

function isValidTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

const text = (max: number) => z.string().trim().min(1, 'is required').max(max);

export const timezoneField = z
  .string()
  .trim()
  .refine(isValidTimeZone, 'must be an IANA time zone, e.g. Asia/Kolkata')
  .openapi({ example: 'Asia/Kolkata' });

export const countryCodeField = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{2}$/, 'must be an ISO 3166-1 alpha-2 code, e.g. IN')
  .openapi({ example: 'IN' });

const branchFields = {
  name: text(120).openapi({ example: 'Kothrud' }),
  addressLine1: text(200).openapi({ example: '12 Karve Road' }),
  addressLine2: z.string().trim().max(200).optional(),
  city: text(100).openapi({ example: 'Pune' }),
  state: text(100).openapi({ example: 'Maharashtra' }),
  postalCode: text(20).openapi({ example: '411038' }),
  countryCode: countryCodeField.default('IN'),
  timezone: timezoneField.default('Asia/Kolkata'),
  phone: phoneField.optional(),
};

export const createBranchBodySchema = z
  .object(branchFields)
  .strict()
  .openapi('CreateBranchRequest');

export const updateBranchBodySchema = z
  .object({
    name: branchFields.name.optional(),
    addressLine1: branchFields.addressLine1.optional(),
    addressLine2: z.string().trim().max(200).nullable().optional(),
    city: branchFields.city.optional(),
    state: branchFields.state.optional(),
    postalCode: branchFields.postalCode.optional(),
    countryCode: countryCodeField.optional(),
    timezone: timezoneField.optional(),
    phone: phoneField.nullable().optional(),
    isActive: z.boolean().optional().openapi({ description: 'false deactivates the branch.' }),
  })
  .strict()
  .refine((body) => Object.keys(body).length > 0, 'at least one field is required')
  .openapi('UpdateBranchRequest');

export const branchParamsSchema = z.object({ gymId: z.uuid(), branchId: z.uuid() });

export const listBranchesQuerySchema = z
  .object({
    includeInactive: z
      .enum(['true', 'false'])
      .default('false')
      .transform((v) => v === 'true')
      .openapi({ description: 'Include deactivated branches.' }),
  })
  .strict();

export type CreateBranchBody = z.infer<typeof createBranchBodySchema>;
export type UpdateBranchBody = z.infer<typeof updateBranchBodySchema>;
export type ListBranchesQuery = z.infer<typeof listBranchesQuerySchema>;
