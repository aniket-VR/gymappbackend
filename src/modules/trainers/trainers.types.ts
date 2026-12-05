import type { TrainerSpecialization } from '../../generated/prisma/client.js';
import { paginationMetaSchema } from '../../utils/pagination.js';
import { z } from '../../utils/zod.js';
import type { TrainerWithDetails } from './trainers.repository.js';

export const TRAINER_SPECIALIZATIONS = [
  'STRENGTH_TRAINING',
  'WEIGHT_LOSS',
  'BODYBUILDING',
  'CROSSFIT',
  'FUNCTIONAL_TRAINING',
  'YOGA',
  'PILATES',
  'ZUMBA',
  'AEROBICS',
  'CARDIO',
  'MARTIAL_ARTS',
  'BOXING',
  'NUTRITION',
  'PHYSIOTHERAPY',
  'SENIOR_FITNESS',
  'PRENATAL_FITNESS',
  'SPORTS_CONDITIONING',
] as const satisfies readonly TrainerSpecialization[];

export const specializationSchema = z
  .enum(TRAINER_SPECIALIZATIONS)
  .openapi('TrainerSpecialization');

export const certificationSchema = z
  .object({
    name: z.string().trim().min(1).max(120).openapi({ example: 'ACE Certified Personal Trainer' }),
    issuer: z.string().trim().min(1).max(120).optional().openapi({ example: 'ACE' }),
    year: z
      .number()
      .int()
      .min(1950)
      .max(new Date().getUTCFullYear() + 1)
      .optional()
      .openapi({ example: 2022 }),
  })
  .strict()
  .openapi('Certification');

export type Certification = z.infer<typeof certificationSchema>;

export const trainerSchema = z
  .object({
    staffId: z.uuid(),
    userId: z.uuid(),
    fullName: z.string(),
    email: z.string(),
    phone: z.string().nullable(),
    role: z.enum(['OWNER', 'MANAGER', 'RECEPTIONIST', 'TRAINER']).openapi('GymRole'),
    staffStatus: z.enum(['ACTIVE', 'REVOKED']),
    bio: z.string().nullable(),
    experienceYears: z.number().int().nullable(),
    specializations: z.array(specializationSchema),
    certifications: z.array(certificationSchema),
    languages: z.array(z.string()).openapi({ example: ['en', 'hi', 'mr'] }),
    branchIds: z.array(z.uuid()).openapi({ description: 'Branches where they train.' }),
    isPublic: z.boolean(),
    updatedAt: z.iso.datetime(),
  })
  .openapi('Trainer');

export type TrainerData = z.infer<typeof trainerSchema>;

/** Certifications are stored as JSONB; anything malformed is dropped rather than trusted. */
function readCertifications(value: unknown): Certification[] {
  const parsed = z.array(certificationSchema).safeParse(value);
  return parsed.success ? parsed.data : [];
}

export function toTrainerData(trainer: TrainerWithDetails): TrainerData {
  return {
    staffId: trainer.staffId,
    userId: trainer.staff.userId,
    fullName: trainer.staff.user.fullName,
    email: trainer.staff.user.email,
    phone: trainer.staff.user.phone,
    role: trainer.staff.role,
    staffStatus: trainer.staff.status,
    bio: trainer.bio,
    experienceYears: trainer.experienceYears,
    specializations: trainer.specializations,
    certifications: readCertifications(trainer.certifications),
    languages: trainer.languages,
    branchIds: trainer.branches.map((b) => b.branchId),
    isPublic: trainer.isPublic,
    updatedAt: trainer.updatedAt.toISOString(),
  };
}

export const trainerResponseSchema = z.object({ data: trainerSchema }).openapi('TrainerResponse');
export const trainerListResponseSchema = z
  .object({ data: z.array(trainerSchema), meta: paginationMetaSchema })
  .openapi('TrainerListResponse');
