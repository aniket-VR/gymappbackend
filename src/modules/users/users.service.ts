import { ConflictError, NotFoundError } from '../../utils/errors.js';
import * as usersRepository from './users.repository.js';
import { type PublicUser, toPublicUser } from './users.types.js';
import type { UpdateMeBody } from './users.validation.js';

export async function getMe(userId: string): Promise<PublicUser> {
  const user = await usersRepository.findUserById(userId);
  if (!user) throw new NotFoundError('User not found');
  return toPublicUser(user);
}

/** Updates the caller's own profile. Email changes need re-verification and come later. */
export async function updateMe(userId: string, input: UpdateMeBody): Promise<PublicUser> {
  if (input.phone) {
    const owner = await usersRepository.findUserByPhone(input.phone);
    if (owner && owner.id !== userId) {
      throw new ConflictError('An account with this phone number already exists', 'PHONE_TAKEN');
    }
  }

  const user = await usersRepository.updateUser(userId, {
    ...(input.fullName !== undefined ? { fullName: input.fullName } : {}),
    ...(input.phone !== undefined ? { phone: input.phone } : {}),
  });
  return toPublicUser(user);
}
