import { z } from '../../utils/zod.js';
import { GYM_ROLES, PERMISSIONS, permissionsOf, rankOf } from './roles.permissions.js';

export const roleInfoSchema = z
  .object({
    role: z.enum(GYM_ROLES),
    rank: z.number().int().openapi({
      description: 'Staff can only manage roles ranked strictly below their own (OWNER: anyone).',
    }),
    permissions: z.array(z.enum(PERMISSIONS)),
  })
  .openapi('RoleInfo');

export const rolesResponseSchema = z
  .object({ data: z.array(roleInfoSchema) })
  .openapi('RolesResponse');

export type RoleInfo = z.infer<typeof roleInfoSchema>;

export function describeRoles(): RoleInfo[] {
  return GYM_ROLES.map((role) => ({
    role,
    rank: rankOf(role),
    permissions: [...permissionsOf(role)],
  }));
}
