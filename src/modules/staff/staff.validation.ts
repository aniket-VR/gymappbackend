import { paginationQuery } from '../../utils/pagination.js';
import { z } from '../../utils/zod.js';
import { emailField } from '../users/users.validation.js';

const roleField = z.enum(['OWNER', 'MANAGER', 'RECEPTIONIST', 'TRAINER']).openapi('GymRole');

const branchIdsField = z
  .array(z.uuid())
  .min(1)
  .max(100)
  .nullable()
  .transform((ids) => (ids ? [...new Set(ids)] : null))
  .openapi({
    description: 'Limit to these branches; null (or omitted on add) means all branches.',
  });

export const addStaffBodySchema = z
  .object({
    email: emailField.openapi({ description: 'Email of an existing GymConnect account.' }),
    role: roleField,
    branchIds: branchIdsField.optional(),
  })
  .strict()
  .openapi('AddStaffRequest');

export const updateStaffBodySchema = z
  .object({ role: roleField.optional(), branchIds: branchIdsField.optional() })
  .strict()
  .refine((body) => Object.keys(body).length > 0, 'at least one field is required')
  .openapi('UpdateStaffRequest');

export const staffParamsSchema = z.object({ gymId: z.uuid(), staffId: z.uuid() });

export const listStaffQuerySchema = z
  .object({ status: z.enum(['ACTIVE', 'REVOKED']).optional(), ...paginationQuery })
  .strict();

export type AddStaffBody = z.infer<typeof addStaffBodySchema>;
export type UpdateStaffBody = z.infer<typeof updateStaffBodySchema>;
export type ListStaffQuery = z.infer<typeof listStaffQuerySchema>;
