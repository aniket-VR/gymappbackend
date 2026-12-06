import nodemailer, { type Transporter } from 'nodemailer';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
}

let transporter: Transporter | null = null;

function smtp(host: string): Transporter {
  transporter ??= nodemailer.createTransport({
    host,
    port: env.SMTP_PORT,
    secure: env.smtpSecure,
    // STARTTLS is required unless the connection is TLS from the start.
    requireTLS: !env.smtpSecure && env.isProduction,
    ...(env.SMTP_USER && env.SMTP_PASSWORD
      ? { auth: { user: env.SMTP_USER, pass: env.SMTP_PASSWORD } }
      : {}),
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  });
  return transporter;
}

/**
 * Outgoing email. With SMTP_HOST set, messages go to that SMTP server (any provider: SES,
 * Postmark, Brevo... or Mailpit locally). Without it (development and tests only; production
 * requires SMTP_HOST) they are written to the log. The body may contain one-time tokens, so it is
 * never logged in production. Tests spy on `mailer.send`. Throws when the SMTP server refuses, so
 * callers (the notification worker) can retry.
 */
export const mailer = {
  async send(message: EmailMessage): Promise<void> {
    if (env.SMTP_HOST) {
      await smtp(env.SMTP_HOST).sendMail({ from: env.EMAIL_FROM, ...message });
      return;
    }
    if (env.isProduction) {
      // Unreachable with a valid production configuration (SMTP_HOST is required).
      throw new Error('No SMTP server is configured');
    }
    logger.info(
      { to: message.to, subject: message.subject, body: message.text },
      'Email (development log transport)',
    );
  },
};
