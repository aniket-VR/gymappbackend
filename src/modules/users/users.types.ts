import type { User } from '../../generated/prisma/client.js';
import { z } from '../../utils/zod.js';

/** The user fields that are safe to return to the user themself. Never includes secrets. */
export const publicUserSchema = z
  .object({
    id: z.uuid().openapi({ example: '019a1b2c-3d4e-7f60-8a9b-0c1d2e3f4a5b' }),
    email: z.email().openapi({ example: 'owner@example.com' }),
    emailVerified: z.boolean(),
    phone: z.string().nullable().openapi({ example: '+919876543210' }),
    fullName: z.string().openapi({ example: 'Asha Patil' }),
    status: z.enum(['ACTIVE', 'SUSPENDED']),
    platformRole: z.enum(['SUPER_ADMIN']).nullable().openapi({
      description: 'Platform-level role. null for everyone except platform administrators.',
    }),
    createdAt: z.iso.datetime().openapi({ example: '2026-12-05T05:30:00.000Z' }),
  })
  .openapi('User');

export type PublicUser = z.infer<typeof publicUserSchema>;

export function toPublicUser(user: User): PublicUser {
  return {
    id: user.id,
    email: user.email,
    emailVerified: user.emailVerifiedAt !== null,
    phone: user.phone,
    fullName: user.fullName,
    status: user.status,
    platformRole: user.platformRole,
    createdAt: user.createdAt.toISOString(),
  };
}

export const userResponseSchema = z.object({ data: publicUserSchema }).openapi('UserResponse');
