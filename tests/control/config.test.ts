import { expect, test } from "bun:test";

import { readControlConfig } from "../../packages/control/src/config.js";

const local = {
  CONTROL_DATABASE_URL: "file:/private/tmp/telephone-control-test.db",
  AUTH_BASE_URL: "http://localhost:8080",
  AUTH_SECRET: "test-secret-with-at-least-32-characters",
  PORT: "0",
  SMTP_HOST: "smtp.example.test",
  SMTP_PORT: "587",
  SMTP_TLS_MODE: "starttls",
  SMTP_USER: "test-user",
  SMTP_PASSWORD: "test-password",
  AUTH_EMAIL_FROM: "hello@example.test",
};

test("control startup requires complete auth and SMTP configuration", () => {
  const config = readControlConfig(local);
  expect(config.databaseAuthToken).toBeUndefined();
  expect(config.port).toBe(0);
  expect(config.smtp.mode).toBe("starttls");
  expect(() =>
    readControlConfig({ ...local, SMTP_PASSWORD: undefined }),
  ).toThrow("Missing SMTP_PASSWORD");
  expect(() => readControlConfig({ ...local, AUTH_SECRET: "short" })).toThrow(
    "Invalid AUTH_SECRET",
  );
  expect(() =>
    readControlConfig({ ...local, AUTH_BASE_URL: "http://public.example" }),
  ).toThrow("Invalid AUTH_BASE_URL");
});

test("remote control DB requires its own data-plane token", () => {
  const remote = {
    ...local,
    CONTROL_DATABASE_URL: "libsql://control.example.test",
  };
  expect(() => readControlConfig(remote)).toThrow(
    "Missing CONTROL_DATABASE_AUTH_TOKEN",
  );
  expect(
    readControlConfig({
      ...remote,
      CONTROL_DATABASE_AUTH_TOKEN: "database-token",
    }).databaseAuthToken,
  ).toBe("database-token");
  expect(() =>
    readControlConfig({
      ...remote,
      CONTROL_DATABASE_URL: "libsql://control.example.test?authToken=inline",
      CONTROL_DATABASE_AUTH_TOKEN: "database-token",
    }),
  ).toThrow("Invalid CONTROL_DATABASE_URL");
  expect(() =>
    readControlConfig({
      ...local,
      CONTROL_DATABASE_AUTH_TOKEN: "database-token",
    }),
  ).toThrow("Local CONTROL_DATABASE_URL cannot use a remote auth token");
});

test("SMTP security mode and sender are finite", () => {
  expect(() => readControlConfig({ ...local, SMTP_TLS_MODE: "plain" })).toThrow(
    "Invalid SMTP_TLS_MODE",
  );
  expect(() => readControlConfig({ ...local, SMTP_PORT: "0" })).toThrow(
    "Invalid SMTP_PORT",
  );
  expect(() =>
    readControlConfig({ ...local, AUTH_EMAIL_FROM: "not-an-address" }),
  ).toThrow("Invalid AUTH_EMAIL_FROM");
});
