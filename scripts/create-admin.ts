/**
 * Creates a platform administrator, or promotes an existing user to one.
 * There is intentionally no API for this: platform admins are created only by someone with
 * shell and database access.
 *
 *   npm run admin:create -- --email admin@example.com --name "Platform Admin"
 *
 * For a new user the password is prompted for (hidden), never passed as an argument, so it does
 * not end up in shell history or the process list.
 */
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { parseArgs } from 'node:util';
import { disconnectDatabase, prisma } from '../src/config/database.js';
import { emailField, fullNameField, passwordField } from '../src/modules/users/users.validation.js';
import { hashPassword } from '../src/utils/password.js';

/** Prompts without echoing what is typed. One interface serves every prompt. */
function createHiddenPrompt() {
  const sink = new Writable({ write: (_chunk, _encoding, done) => done() });
  const rl = createInterface({ input: process.stdin, output: sink, terminal: true });
  // The async iterator buffers lines, so piped input (several lines at once) is not lost.
  const lines: AsyncIterator<string> = rl[Symbol.asyncIterator]();
  return {
    async ask(question: string): Promise<string> {
      process.stdout.write(question);
      const line = await lines.next();
      process.stdout.write('\n');
      if (line.done) fail('no input');
      return line.value;
    },
    close: () => rl.close(),
  };
}

function fail(message: string): never {
  process.stderr.write(`Error: ${message}\n`);
  process.exit(1);
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: { email: { type: 'string' }, name: { type: 'string' } },
  });

  const email = emailField.safeParse(values.email ?? '');
  if (!email.success) fail('--email must be a valid email address');

  const existing = await prisma.user.findUnique({ where: { email: email.data } });
  if (existing) {
    if (existing.platformRole === 'SUPER_ADMIN') {
      process.stdout.write(`${email.data} is already a platform administrator.\n`);
      return;
    }
    await prisma.user.update({
      where: { id: existing.id },
      // Bumping the token version makes the user sign in again to pick up the new role cleanly.
      data: { platformRole: 'SUPER_ADMIN', tokenVersion: { increment: 1 } },
    });
    process.stdout.write(`Promoted existing user ${email.data} to SUPER_ADMIN.\n`);
    return;
  }

  const name = fullNameField.safeParse(values.name ?? '');
  if (!name.success) fail('--name is required when creating a new user');

  const prompt = createHiddenPrompt();
  const password = await prompt.ask('Password: ');
  const parsed = passwordField.safeParse(password);
  if (!parsed.success) fail(`password ${parsed.error.issues[0]?.message ?? 'is invalid'}`);
  const repeated = await prompt.ask('Repeat password: ');
  prompt.close();
  if (repeated !== password) fail('passwords do not match');

  await prisma.user.create({
    data: {
      email: email.data,
      fullName: name.data,
      passwordHash: await hashPassword(password),
      platformRole: 'SUPER_ADMIN',
      emailVerifiedAt: new Date(),
    },
  });
  process.stdout.write(`Created platform administrator ${email.data}.\n`);
}

try {
  await main();
} finally {
  await disconnectDatabase();
}
