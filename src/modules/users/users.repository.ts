import { type Db, prisma } from '../../config/database.js';
import type { Prisma, User } from '../../generated/prisma/client.js';

export function findUserById(id: string, db: Db = prisma): Promise<User | null> {
  return db.user.findUnique({ where: { id } });
}

/** `email` must already be normalised (trimmed, lowercase); validation does this. */
export function findUserByEmail(email: string, db: Db = prisma): Promise<User | null> {
  return db.user.findUnique({ where: { email } });
}

export function findUserByPhone(phone: string, db: Db = prisma): Promise<User | null> {
  return db.user.findUnique({ where: { phone } });
}

export function createUser(data: Prisma.UserCreateInput, db: Db = prisma): Promise<User> {
  return db.user.create({ data });
}

export function updateUser(
  id: string,
  data: Prisma.UserUpdateInput,
  db: Db = prisma,
): Promise<User> {
  return db.user.update({ where: { id }, data });
}

/** Invalidates every access token issued to the user so far. */
export function incrementTokenVersion(id: string, db: Db = prisma): Promise<User> {
  return db.user.update({
    where: { id },
    data: { tokenVersion: { increment: 1 } },
  });
}
