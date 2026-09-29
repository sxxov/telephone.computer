import addressparser from "nodemailer/lib/addressparser";
import nodemailer from "nodemailer";

import type { AuthEmail } from "./auth.js";

export interface SMTPConfig {
  host: string;
  port: number;
  mode: "implicit_tls" | "starttls";
  user: string;
  password: string;
  from: string;
}

export function createSMTPEmailSender(
  config: r<SMTPConfig>,
): (message: r<AuthEmail>) => Promise<void> {
  validateSMTPConfig(config);
  const transport = nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.mode === "implicit_tls",
    requireTLS: config.mode === "starttls",
    ignoreTLS: false,
    opportunisticTLS: false,
    auth: { user: config.user, pass: config.password },
    tls: { rejectUnauthorized: true },
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 30_000,
    dnsTimeout: 10_000,
    logger: false,
    debug: false,
    transactionLog: false,
  });

  return async (message: r<AuthEmail>): Promise<void> => {
    const recipient = addressparser(message.to, { flatten: true });
    const to = recipient[0];
    if (
      recipient.length !== 1 ||
      to === undefined ||
      to.address.length === 0 ||
      (message.subject !== "Verify your email" &&
        message.subject !== "Reset your password") ||
      message.url.length === 0 ||
      message.url.length > 2_048
    ) {
      throw new Error("Invalid authentication email message");
    }

    const text =
      message.subject === "Verify your email"
        ? `Verify your email using this link:\n\n${message.url}`
        : `Reset your password using this link:\n\n${message.url}`;

    let info;
    try {
      info = await transport.sendMail({
        from: config.from,
        to: to.address,
        subject: message.subject,
        text,
        disableFileAccess: true,
        disableUrlAccess: true,
      });
    } catch {
      throw new Error("SMTP email delivery failed");
    }

    const accepted = info.accepted.some(
      (address) => address.toLowerCase() === to.address.toLowerCase(),
    );
    if (!accepted || info.rejected.length !== 0) {
      throw new Error("SMTP server did not accept the email recipient");
    }
  };
}

function validateSMTPConfig(config: r<SMTPConfig>): void {
  if (
    config.host.length === 0 ||
    /[\s\r\n]/u.test(config.host) ||
    !Number.isInteger(config.port) ||
    config.port < 1 ||
    config.port > 65_535 ||
    (config.mode !== "implicit_tls" && config.mode !== "starttls") ||
    config.user.length === 0 ||
    config.password.length === 0 ||
    /[\0\r\n]/u.test(config.user) ||
    /[\0\r\n]/u.test(config.password) ||
    /[\r\n]/u.test(config.from)
  ) {
    throw new Error("Invalid SMTP configuration");
  }

  const sender = addressparser(config.from, { flatten: true });
  if (sender.length !== 1 || sender[0]?.address.length === 0) {
    throw new Error("SMTP configuration requires one From address");
  }
}
