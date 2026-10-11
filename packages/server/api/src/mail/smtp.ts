import type { SendEmailPayload } from "@server/common/jobs/kinds";
import { runWithDeadline } from "@server/common/platform/deadline";
import { AppError, errorFields } from "@server/common/platform/errors";
import type { createLogger } from "@server/common/platform/logger";
import { once } from "node:events";
import { connect, isIP, type Socket } from "node:net";
import { connect as connectTLS } from "node:tls";
import nodemailer from "nodemailer";

export type SMTPConfig = {
  host: string;
  port: number;
  mode: "implicit_tls" | "starttls";
  user: string;
  password: string;
  from: string;
};

export type SMTPTransportLimits = {
  connectionMs: number;
  greetingMs: number;
  dnsMs: number;
  socketMs: number;
};

type SMTPMessage = {
  from: string;
  to: string;
  subject: "Verify your email" | "Reset your password";
  text: string;
  disableFileAccess: true;
  disableUrlAccess: true;
};

type MailTransport = {
  sendMail: (
    message: r<SMTPMessage>,
  ) => Promise<{ accepted: readonly string[]; rejected: readonly string[] }>;
  close: () => void;
};

export type MailTransportFactory = (
  config: r<SMTPConfig>,
  limits: r<SMTPTransportLimits>,
  signal: AbortSignal,
) => MailTransport;

export type MailSender = (
  payload: r<SendEmailPayload>,
  signal: AbortSignal,
) => Promise<void>;

export const createSMTPTransport: MailTransportFactory = (
  config,
  limits,
  signal,
) => {
  let socket: Socket | undefined;
  const implicitTLS = config.mode === "implicit_tls";
  const transport = nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: implicitTLS,
    requireTLS: !implicitTLS,
    ignoreTLS: false,
    opportunisticTLS: false,
    auth: { user: config.user, pass: config.password },
    tls: { rejectUnauthorized: true },
    connectionTimeout: limits.connectionMs,
    greetingTimeout: limits.greetingMs,
    socketTimeout: limits.socketMs,
    dnsTimeout: limits.dnsMs,
    logger: false,
    debug: false,
    transactionLog: false,
    getSocket(_options, callback) {
      if (signal.aborted) {
        callback(new AppError("smtp_aborted", { cause: signal.reason }));
        return;
      }
      const connectionSignal = AbortSignal.any([
        signal,
        AbortSignal.timeout(Math.min(limits.connectionMs, limits.dnsMs)),
      ]);
      const connection = implicitTLS
        ? connectTLS({
            host: config.host,
            port: config.port,
            rejectUnauthorized: true,
            ...(isIP(config.host) === 0 ? { servername: config.host } : {}),
          })
        : connect({ host: config.host, port: config.port });
      socket = connection;
      void once(connection, implicitTLS ? "secureConnect" : "connect", {
        signal: connectionSignal,
      }).then(
        () => callback(null, { connection, secured: implicitTLS }),
        (error: unknown) => {
          connection.destroy();
          callback(new AppError("smtp_connection_failed", { cause: error }));
        },
      );
    },
  });
  return {
    sendMail: (message) => transport.sendMail(message),
    close: () => {
      socket?.destroy();
      transport.close();
    },
  };
};

export function createSMTPMailSender(
  config: r<SMTPConfig>,
  factory: r<MailTransportFactory>,
  limits: r<SMTPTransportLimits>,
  deadlineMs: number,
  logger: r<ReturnType<typeof createLogger>>,
): MailSender {
  return (payload, parent) =>
    runWithDeadline(
      async (signal) => {
        signal.throwIfAborted();
        const transport = factory(config, limits, signal);
        const close = () => transport.close();
        signal.addEventListener("abort", close, { once: true });
        try {
          signal.throwIfAborted();
          const verification = payload.template === "verify_email";
          const info = await transport.sendMail({
            from: config.from,
            to: payload.to,
            subject: verification ? "Verify your email" : "Reset your password",
            text: `${verification ? "Verify your email" : "Reset your password"} using this link:\n\n${payload.url}`,
            disableFileAccess: true,
            disableUrlAccess: true,
          });
          if (
            info.rejected.length !== 0 ||
            !info.accepted.some(
              (address) => address.toLowerCase() === payload.to.toLowerCase(),
            )
          )
            throw new AppError("smtp_recipient_rejected", {});
        } catch (error) {
          throw new AppError("smtp_delivery_failed", { cause: error });
        } finally {
          signal.removeEventListener("abort", close);
          transport.close();
        }
      },
      deadlineMs,
      {
        parent,
        onLateError: (error) =>
          logger.error("smtp.late_error", errorFields(error)),
      },
    );
}
