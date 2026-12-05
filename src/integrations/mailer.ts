import { env } from '../config/env.js';
import { logger } from '../config/logger.js';

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
}

/**
 * Outgoing email. Phase 2 has no email provider yet, so messages are written to the log in
 * development only. In production the body (which contains one-time tokens) is NEVER logged.
 * A real provider (SES, Postmark, ...) replaces `send` in the notifications phase; callers do not
 * change. Tests spy on `mailer.send` to read the tokens.
 */
export const mailer = {
  // Async on purpose: the real provider will be a network call.
  // eslint-disable-next-line @typescript-eslint/require-await
  async send(message: EmailMessage): Promise<void> {
    if (env.isProduction) {
      logger.warn(
        { subject: message.subject },
        'Email not sent: no email provider is configured (notifications phase)',
      );
      return;
    }
    logger.info(
      { to: message.to, subject: message.subject, body: message.text },
      'Email (development log transport)',
    );
  },
};
