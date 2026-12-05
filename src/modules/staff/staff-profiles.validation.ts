import { z } from '../../utils/zod.js';
import { phoneField } from '../users/users.validation.js';

const calendarDate = z.iso.date().openapi({ example: '2026-04-01', description: 'YYYY-MM-DD' });

export const updateStaffProfileBodySchema = z
  .object({
    jobTitle: z.string().trim().min(1).max(100).nullable().optional(),
    employeeCode: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9/_-]{1,30}$/, 'may contain letters, digits, / _ - (max 30)')
      .nullable()
      .optional()
      .openapi({ example: 'IT-0042' }),
    joinedOn: calendarDate.nullable().optional(),
    leftOn: calendarDate.nullable().optional(),
    emergencyContactName: z.string().trim().min(1).max(100).nullable().optional(),
    emergencyContactPhone: phoneField.nullable().optional(),
    notes: z.string().trim().max(2000).nullable().optional(),
  })
  .strict()
  .refine((body) => Object.keys(body).length > 0, 'at least one field is required')
  .openapi('UpdateStaffProfileRequest');

export type UpdateStaffProfileBody = z.infer<typeof updateStaffProfileBodySchema>;
