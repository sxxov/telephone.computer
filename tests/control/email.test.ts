import { expect, test } from "bun:test";

import {
  createSMTPEmailSender,
  type SMTPConfig,
} from "../../packages/control/src/email.js";

test("SMTP email sender accepts both TLS modes without connecting", () => {
  const modes: SMTPConfig["mode"][] = ["implicit_tls", "starttls"];
  for (const mode of modes) {
    const deliver = createSMTPEmailSender({
      host: "smtp.example.test",
      port: mode === "implicit_tls" ? 465 : 587,
      mode,
      user: "test-user",
      password: "test-password",
      from: "Telephone Computer <no-reply@example.test>",
    });

    expect(deliver).toBeFunction();
  }
});

test("SMTP email sender rejects invalid or multi-address configuration", () => {
  expect(() =>
    createSMTPEmailSender({
      host: "smtp.example.test",
      port: 65_536,
      mode: "implicit_tls",
      user: "test-user",
      password: "test-password",
      from: "no-reply@example.test",
    }),
  ).toThrow("Invalid SMTP configuration");

  expect(() =>
    createSMTPEmailSender({
      host: "smtp.example.test",
      port: 587,
      mode: "starttls",
      user: "test-user",
      password: "test-password",
      from: "one@example.test, two@example.test",
    }),
  ).toThrow("SMTP configuration requires one From address");
});
