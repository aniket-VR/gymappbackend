import { paginationMetaSchema } from '../../utils/pagination.js';
import { z } from '../../utils/zod.js';
import type { StaffWithDetails } from './staff.repository.js';

export const staffSchema = z
  .object({
    id: z.uuid(),
    userId: z.uuid(),
    email: z.string(),
    fullName: z.string(),
    phone: z.string().nullable(),
    role: z.enum(['OWNER', 'MANAGER', 'RECEPTIONIST', 'TRAINER']).openapi('GymRole'),
    status: z.enum(['ACTIVE', 'REVOKED']),
    branchIds: z
      .array(z.uuid())
      .nullable()
      .openapi({ description: 'null means access to every branch.' }),
    createdAt: z.iso.datetime(),
    revokedAt: z.iso.datetime().nullable(),
  })
  .openapi('Staff');

export type StaffData = z.infer<typeof staffSchema>;

export function toStaffData(staff: StaffWithDetails): StaffData {
  return {
    id: staff.id,
    userId: staff.userId,
    email: staff.user.email,
    fullName: staff.user.fullName,
    phone: staff.user.phone,
    role: staff.role,
    status: staff.status,
    branchIds: staff.branchAccess.length > 0 ? staff.branchAccess.map((b) => b.branchId) : null,
    createdAt: staff.createdAt.toISOString(),
    revokedAt: staff.revokedAt?.toISOString() ?? null,
  };
}

export const staffResponseSchema = z.object({ data: staffSchema }).openapi('StaffResponse');
export const staffListResponseSchema = z
  .object({ data: z.array(staffSchema), meta: paginationMetaSchema })
  .openapi('StaffListResponse');
