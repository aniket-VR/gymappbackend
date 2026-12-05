import { paginationQuery } from '../../utils/pagination.js';
import { z } from '../../utils/zod.js';
import { certificationSchema, specializationSchema } from './trainers.types.js';

const unique = <T>(items: T[]) => [...new Set(items)];

const bioField = z.string().trim().max(2000);
const experienceField = z.number().int().min(0).max(70);
const specializationsField = z.array(specializationSchema).max(17).transform(unique);
const certificationsField = z.array(certificationSchema).max(20);
const languagesField = z
  .array(
    z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z]{2}$/, 'must be an ISO 639-1 code, e.g. "hi"'),
  )
  .max(10)
  .transform(unique)
  .openapi({ example: ['en', 'hi', 'mr'] });
const branchIdsField = z.array(z.uuid()).max(100).transform(unique);

export const createTrainerProfileBodySchema = z
  .object({
    bio: bioField.optional(),
    experienceYears: experienceField.optional(),
    specializations: specializationsField.default([]),
    certifications: certificationsField.default([]),
    languages: languagesField.default([]),
    branchIds: branchIdsField.default([]),
    isPublic: z.boolean().default(false),
  })
  .strict()
  .openapi('CreateTrainerProfileRequest');

/** Fields a trainer may change on their own profile without trainers:manage. */
export const SELF_EDITABLE_FIELDS = [
  'bio',
  'experienceYears',
  'specializations',
  'certifications',
  'languages',
] as const;

export const updateTrainerProfileBodySchema = z
  .object({
    bio: bioField.nullable().optional(),
    experienceYears: experienceField.nullable().optional(),
    specializations: specializationsField.optional(),
    certifications: certificationsField.optional(),
    languages: languagesField.optional(),
    branchIds: branchIdsField
      .optional()
      .openapi({ description: 'Needs trainers:manage (not editable by the trainer).' }),
    isPublic: z
      .boolean()
      .optional()
      .openapi({ description: 'Needs trainers:manage (not editable by the trainer).' }),
  })
  .strict()
  .refine((body) => Object.keys(body).length > 0, 'at least one field is required')
  .openapi('UpdateTrainerProfileRequest');

export const listTrainersQuerySchema = z
  .object({
    specialization: specializationSchema.optional(),
    branchId: z.uuid().optional(),
    ...paginationQuery,
  })
  .strict();

export type CreateTrainerProfileBody = z.infer<typeof createTrainerProfileBodySchema>;
export type UpdateTrainerProfileBody = z.infer<typeof updateTrainerProfileBodySchema>;
export type ListTrainersQuery = z.infer<typeof listTrainersQuerySchema>;
