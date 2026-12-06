import type { Gym, GymBranch } from '../../generated/prisma/client.js';
import { z } from '../../utils/zod.js';

export const gymSchema = z
  .object({
    id: z.uuid(),
    name: z.string().openapi({ example: 'Iron Temple Fitness' }),
    slug: z.string().openapi({ example: 'iron-temple-pune' }),
    status: z.enum(['ACTIVE', 'SUSPENDED']),
    email: z.string().nullable(),
    phone: z.string().nullable(),
    legalName: z.string().nullable(),
    gstin: z.string().nullable(),
    receiptPrefix: z.string(),
    pettyCashLimitPaise: z.number().int(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .openapi('Gym');

export const branchSchema = z
  .object({
    id: z.uuid(),
    gymId: z.uuid(),
    name: z.string(),
    addressLine1: z.string(),
    addressLine2: z.string().nullable(),
    city: z.string(),
    state: z.string(),
    postalCode: z.string(),
    countryCode: z.string().openapi({ example: 'IN' }),
    timezone: z.string().openapi({ example: 'Asia/Kolkata' }),
    phone: z.string().nullable(),
    isActive: z.boolean(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .openapi('Branch');

const roleSchema = z.enum(['OWNER', 'MANAGER', 'RECEPTIONIST', 'TRAINER']).openapi('GymRole');

export const myGymSchema = z
  .object({
    gym: gymSchema,
    role: roleSchema,
    branchIds: z
      .array(z.uuid())
      .nullable()
      .openapi({ description: 'Branches you may act on; null means all branches.' }),
  })
  .openapi('MyGym');

export type GymData = z.infer<typeof gymSchema>;
export type BranchData = z.infer<typeof branchSchema>;
export type MyGymData = z.infer<typeof myGymSchema>;

export function toGymData(gym: Gym): GymData {
  return {
    id: gym.id,
    name: gym.name,
    slug: gym.slug,
    status: gym.status,
    email: gym.email,
    phone: gym.phone,
    legalName: gym.legalName,
    gstin: gym.gstin,
    receiptPrefix: gym.receiptPrefix,
    pettyCashLimitPaise: gym.pettyCashLimitPaise,
    createdAt: gym.createdAt.toISOString(),
    updatedAt: gym.updatedAt.toISOString(),
  };
}

export function toBranchData(branch: GymBranch): BranchData {
  return {
    id: branch.id,
    gymId: branch.gymId,
    name: branch.name,
    addressLine1: branch.addressLine1,
    addressLine2: branch.addressLine2,
    city: branch.city,
    state: branch.state,
    postalCode: branch.postalCode,
    countryCode: branch.countryCode,
    timezone: branch.timezone,
    phone: branch.phone,
    isActive: branch.isActive,
    createdAt: branch.createdAt.toISOString(),
    updatedAt: branch.updatedAt.toISOString(),
  };
}

export const gymResponseSchema = z.object({ data: gymSchema }).openapi('GymResponse');
export const createGymResponseSchema = z
  .object({ data: z.object({ gym: gymSchema, branch: branchSchema, role: roleSchema }) })
  .openapi('CreateGymResponse');
export const myGymsResponseSchema = z
  .object({ data: z.array(myGymSchema) })
  .openapi('MyGymsResponse');
export const branchResponseSchema = z.object({ data: branchSchema }).openapi('BranchResponse');
export const branchListResponseSchema = z
  .object({ data: z.array(branchSchema) })
  .openapi('BranchListResponse');
