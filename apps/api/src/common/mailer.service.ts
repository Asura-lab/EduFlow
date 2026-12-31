import { Injectable, Inject } from "@nestjs/common";
import { createTransport, type Transporter } from "nodemailer";
import { PINO_LOGGER } from "./logger.token.js";
import type { Logger } from "pino";

// SMTP mailer: Mailpit in dev (localhost:1025), real SMTP via env in prod.
// Send failures are logged and swallowed: an invite must not fail because the
// mail server is down; the admin UI still shows the invite link as a fallback.
@Injectable()
export class Mailer {
  private transporter: Transporter | null = null;

  constructor(@Inject(PINO_LOGGER) private readonly log: Logger) {}

  private get transport(): Transporter {
    if (!this.transporter) {
      this.transporter = createTransport({
        host: process.env.SMTP_HOST ?? "localhost",
        port: Number(process.env.SMTP_PORT ?? 1025),
        secure: process.env.SMTP_SECURE === "true",
        auth: process.env.SMTP_USER
          ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
          : undefined,
      });
    }
    return this.transporter;
  }

  async send(opts: { to: string; subject: string; text: string; html: string }): Promise<void> {
    try {
      const info = await this.transport.sendMail({
        from: process.env.MAIL_FROM ?? "EduFlow <no-reply@smtk.edu.mn>",
        to: opts.to,
        subject: opts.subject,
        text: opts.text,
        html: opts.html,
      });
      this.log.info({ to: opts.to, messageId: info.messageId }, "mail sent");
    } catch (e) {
      this.log.error({ to: opts.to, err: e }, "mail send failed");
    }
  }
}
