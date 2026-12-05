import type { ClientType } from '../../generated/prisma/client.js';
import { z } from '../../utils/zod.js';
import { publicUserSchema, type PublicUser } from '../users/users.types.js';

/** Request metadata stored with each refresh token (shown later in a "your devices" list). */
export interface ClientInfo {
  clientType: ClientType;
  userAgent: string | null;
  ipAddress: string | null;
}

/** Result of login, register, refresh and change-password, before the controller shapes it. */
export interface IssuedSession {
  user: PublicUser;
  accessToken: string;
  accessTokenExpiresIn: number;
  refreshToken: string;
  refreshTokenExpiresAt: Date;
  clientType: ClientType;
}

export const authSessionSchema = z
  .object({
    user: publicUserSchema,
    tokenType: z.literal('Bearer'),
    accessToken: z.string().openapi({ description: 'Send as `Authorization: Bearer <token>`.' }),
    accessTokenExpiresIn: z.number().int().openapi({ description: 'Seconds.', example: 900 }),
    refreshToken: z
      .string()
      .optional()
      .openapi({
        description:
          'Mobile clients only. Store it in secure storage. Web clients receive it as an ' +
          'httpOnly cookie instead, and this field is omitted.',
      }),
    refreshTokenExpiresAt: z.iso.datetime(),
  })
  .openapi('AuthSession');

export const authSessionResponseSchema = z
  .object({ data: authSessionSchema })
  .openapi('AuthSessionResponse');

export type AuthSessionData = z.infer<typeof authSessionSchema>;
