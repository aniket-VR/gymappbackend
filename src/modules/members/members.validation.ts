import { paginationQuery } from '../../utils/pagination.js';
import { z } from '../../utils/zod.js';
import { emailField, fullNameField, phoneField } from '../users/users.validation.js';

export const memberGenderSchema = z.enum(['MALE', 'FEMALE', 'OTHER']).openapi('MemberGender');
export const memberStatusSchema = z.enum(['ACTIVE', 'ARCHIVED']).openapi('MemberStatus');

const calendarDate = z.iso.date().openapi({ example: '2026-04-01', description: 'YYYY-MM-DD' });
const dateOfBirthField = calendarDate
  .refine((value) => value >= '1900-01-01', 'must be on or after 1900-01-01')
  .refine((value) => value <= new Date().toISOString().slice(0, 10), 'must not be in the future')
  .openapi({ example: '1995-08-21' });
const addressField = z.string().trim().min(1).max(300);
const emergencyNameField = z.string().trim().min(1).max(100);
const notesField = z
  .string()
  .trim()
  .max(2000)
  .openapi({ description: 'Staff-only notes; never shown in the member app.' });
const joinedOnField = calendarDate.openapi({
  description: "Defaults to today (home branch's time zone). Cannot be in the future.",
});

export const createMemberBodySchema = z
  .object({
    fullName: fullNameField,
    phone: phoneField,
    email: emailField.optional().openapi({
      description: 'Needed to link the member to a GymConnect app account.',
    }),
    gender: memberGenderSchema.optional(),
    dateOfBirth: dateOfBirthField.optional(),
    address: addressField.optional(),
    emergencyContactName: emergencyNameField.optional(),
    emergencyContactPhone: phoneField.optional(),
    notes: notesField.optional(),
    homeBranchId: z.uuid().openapi({ description: 'The branch the member mainly uses.' }),
    joinedOn: joinedOnField.optional(),
  })
  .strict()
  .openapi('CreateMemberRequest');

export const updateMemberBodySchema = z
  .object({
    fullName: fullNameField.optional(),
    phone: phoneField.optional(),
    email: emailField.nullable().optional(),
    gender: memberGenderSchema.nullable().optional(),
    dateOfBirth: dateOfBirthField.nullable().optional(),
    address: addressField.nullable().optional(),
    emergencyContactName: emergencyNameField.nullable().optional(),
    emergencyContactPhone: phoneField.nullable().optional(),
    notes: notesField.nullable().optional(),
    homeBranchId: z.uuid().optional(),
    joinedOn: joinedOnField.optional(),
    status: memberStatusSchema.optional().openapi({
      description:
        'ARCHIVED hides a member who left (not allowed while a subscription is running).',
    }),
  })
  .strict()
  .refine((body) => Object.keys(body).length > 0, 'at least one field is required')
  .openapi('UpdateMemberRequest');

export const assignTrainerBodySchema = z
  .object({
    trainerStaffId: z.uuid().nullable().openapi({
      description:
        "Trainer's staff id (active, with a trainer profile, at the member's home branch); null unassigns.",
    }),
  })
  .strict()
  .openapi('AssignTrainerRequest');

export const memberParamsSchema = z.object({ gymId: z.uuid(), memberId: z.uuid() });

export const listMembersQuerySchema = z
  .object({
    search: z.string().trim().min(1).max(100).optional().openapi({
      description: 'Matches name, email or phone (partial), or the exact member number.',
    }),
    homeBranchId: z.uuid().optional(),
    status: memberStatusSchema.default('ACTIVE'),
    ...paginationQuery,
  })
  .strict();

export type CreateMemberBody = z.infer<typeof createMemberBodySchema>;
export type UpdateMemberBody = z.infer<typeof updateMemberBodySchema>;
export type AssignTrainerBody = z.infer<typeof assignTrainerBodySchema>;
export type ListMembersQuery = z.infer<typeof listMembersQuerySchema>;
