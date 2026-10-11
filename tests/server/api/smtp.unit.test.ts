import {
  createSMTPMailSender,
  type MailTransportFactory,
} from "@server/api/mail/smtp";
import { AppError } from "@server/common/platform/errors";
import { createLogger } from "@server/common/platform/logger";
import { expect, test } from "bun:test";

const config = {
  host: "localhost",
  port: 465,
  mode: "implicit_tls",
  user: "synthetic-user",
  password: "synthetic-password",
  from: "auth@example.test",
} as const;
const limits = {
  connectionMs: 100,
  greetingMs: 100,
  dnsMs: 100,
  socketMs: 100,
};
const payload = {
  template: "verify_email",
  to: "person@example.test",
  url: "https://localhost/api/auth/verify-email?token=synthetic-token",
} as const;
const logger = createLogger({ service: "api", strict: true, sink: () => {} });

test.each(["verify_email", "reset_password"] as const)(
  "SMTP sender renders %s, requires acceptance and closes its transport",
  async (template) => {
    let message:
      Parameters<ReturnType<MailTransportFactory>["sendMail"]>[0] | undefined;
    let closes = 0;
    const factory: MailTransportFactory = () => ({
      sendMail: async (input) => {
        message = input;
        return { accepted: [payload.to], rejected: [] };
      },
      close: () => {
        closes++;
      },
    });
    const send = createSMTPMailSender(config, factory, limits, 100, logger);
    await send({ ...payload, template }, new AbortController().signal);
    expect(message?.to === payload.to).toBe(true);
    expect(message?.text.includes(payload.url)).toBe(true);
    expect(message?.disableFileAccess).toBe(true);
    expect(message?.disableUrlAccess).toBe(true);
    expect(message?.subject).toBe(
      template === "verify_email" ? "Verify your email" : "Reset your password",
    );
    expect(closes).toBe(1);
  },
);

test("SMTP sender rejects delivery when the requested recipient was not accepted", async () => {
  let closes = 0;
  const factory: MailTransportFactory = () => ({
    sendMail: async () => ({ accepted: [], rejected: [payload.to] }),
    close: () => {
      closes++;
    },
  });
  const send = createSMTPMailSender(config, factory, limits, 100, logger);
  await expect(
    send(payload, new AbortController().signal),
  ).rejects.toMatchObject({
    code: "smtp_delivery_failed",
    cause: { code: "smtp_recipient_rejected" },
  });
  expect(closes).toBe(1);
});

test("SMTP sender preserves an unexpected transport failure without exposing its text", async () => {
  const failure = new Error("synthetic recipient and link failure");
  const logs: string[] = [];
  let closes = 0;
  const factory: MailTransportFactory = () => ({
    sendMail: async () => {
      throw failure;
    },
    close: () => {
      closes++;
    },
  });
  const safeLogger = createLogger({
    service: "api",
    strict: true,
    sink: (line) => {
      logs.push(line);
    },
  });
  const send = createSMTPMailSender(config, factory, limits, 100, safeLogger);
  const result = await send(payload, new AbortController().signal).then(
    () => undefined,
    (error: unknown) => error,
  );
  expect(result instanceof AppError).toBe(true);
  if (!(result instanceof AppError))
    throw new Error("Expected SMTP delivery error");
  expect(result.code).toBe("smtp_delivery_failed");
  expect(result.cause === failure).toBe(true);
  expect(closes).toBe(1);
  expect(
    logs.some(
      (line) =>
        line.includes(payload.to) ||
        line.includes(payload.url) ||
        line.includes(failure.message),
    ),
  ).toBe(false);
});

test("SMTP sender deadline aborts and closes an active transport", async () => {
  const started = Promise.withResolvers<void>();
  let activeSignal: AbortSignal | undefined;
  let closes = 0;
  const factory: MailTransportFactory = (_config, _limits, signal) => {
    activeSignal = signal;
    return {
      sendMail: () => {
        started.resolve();
        return new Promise(() => {});
      },
      close: () => {
        closes++;
      },
    };
  };
  const send = createSMTPMailSender(config, factory, limits, 1, logger);
  const result = send(payload, new AbortController().signal);
  await started.promise;
  await expect(result).rejects.toMatchObject({ code: "deadline_exceeded" });
  expect(activeSignal?.aborted).toBe(true);
  expect(closes).toBe(1);
});

test("SMTP sender propagates parent cancellation to its transport", async () => {
  const parent = new AbortController();
  let activeSignal: AbortSignal | undefined;
  let closes = 0;
  const factory: MailTransportFactory = (_config, _limits, signal) => {
    activeSignal = signal;
    return {
      sendMail: () => new Promise(() => {}),
      close: () => {
        closes++;
      },
    };
  };
  const send = createSMTPMailSender(config, factory, limits, 100, logger);
  const result = send(payload, parent.signal);
  parent.abort(new AppError("synthetic_abort", {}));
  await expect(result).rejects.toMatchObject({
    code: "deadline_exceeded",
    cause: { code: "synthetic_abort" },
  });
  expect(activeSignal?.aborted).toBe(true);
  expect(closes).toBe(1);
});
