import {
  createSMTPMailSender,
  createSMTPTransport,
} from "@server/api/mail/smtp";
import { AppError } from "@server/common/platform/errors";
import { createLogger } from "@server/common/platform/logger";
import { expect, test } from "bun:test";
import { makeStalledSMTP } from "../../support/auth-harness-smtp";

test.each(["implicit_tls", "starttls"] as const)(
  "SMTP production transport closes a stalled %s TLS socket on parent cancellation",
  async (mode) => {
    const fixture = await makeStalledSMTP(mode);
    const parent = new AbortController();
    const logs: string[] = [];
    const logger = createLogger({
      service: "api",
      strict: true,
      sink: (line) => {
        logs.push(line);
      },
    });
    const payload = {
      template: "verify_email",
      to: "person@example.test",
      url: "https://localhost/api/auth/verify-email?token=synthetic-token",
    } as const;
    const sender = createSMTPMailSender(
      {
        host: "127.0.0.1",
        port: fixture.port,
        mode,
        user: "synthetic-user",
        password: "synthetic-password",
        from: "auth@example.test",
      },
      createSMTPTransport,
      { connectionMs: 1000, greetingMs: 1000, dnsMs: 1000, socketMs: 1000 },
      1000,
      logger,
    );
    try {
      const result = sender(payload, parent.signal);
      await fixture.handshake;
      parent.abort(new AppError("synthetic_abort", {}));
      await expect(result).rejects.toMatchObject({ code: "deadline_exceeded" });
      await fixture.closed;
      expect(
        logs.some(
          (line) => line.includes(payload.to) || line.includes(payload.url),
        ),
      ).toBe(false);
      expect(fixture.errors.every((name) => name === "Error")).toBe(true);
    } finally {
      parent.abort(new AppError("fixture_cleanup", {}));
      await fixture.cleanup();
    }
  },
);
