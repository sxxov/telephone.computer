import { AppVersion, Env } from "@telephone/api/env";
import { type } from "arktype";
import { describe, expect, test } from "bun:test";

const required = {
  PORT: "0",
  PRIVATE_PORT: "0",
  MIN_APP_VERSION: "1.2.3",
  SHUTDOWN_GRACE_MS: "1000",
  CONTROL_DB_URL: "file:api-test.sqlite",
};

describe("API environment", () => {
  test("parses required settings and applies private-listener and body defaults", () => {
    expect(Env(required)).toEqual({
      PORT: 0,
      PRIVATE_PORT: 0,
      PRIVATE_HOST: "127.0.0.1",
      MIN_APP_VERSION: "1.2.3",
      BODY_LIMIT_BYTES: 1024 * 1024,
      SHUTDOWN_GRACE_MS: 1000,
      CONTROL_DB_URL: "file:api-test.sqlite",
    });
  });

  test("parses explicit listener and body settings", () => {
    expect(
      Env({
        ...required,
        PORT: "65535",
        PRIVATE_PORT: "8081",
        PRIVATE_HOST: "localhost",
        BODY_LIMIT_BYTES: "32",
      }),
    ).toEqual({
      PORT: 65535,
      PRIVATE_PORT: 8081,
      PRIVATE_HOST: "localhost",
      MIN_APP_VERSION: "1.2.3",
      BODY_LIMIT_BYTES: 32,
      SHUTDOWN_GRACE_MS: 1000,
      CONTROL_DB_URL: "file:api-test.sqlite",
    });
  });

  test.each(["-1", "65536", "1.5", "NaN", ""])(
    "rejects invalid listener port %s",
    (port) => {
      expect(Env({ ...required, PORT: port })).toBeInstanceOf(type.errors);
      expect(Env({ ...required, PRIVATE_PORT: port })).toBeInstanceOf(
        type.errors,
      );
    },
  );

  test.each(["0", "-1", "1.5", "NaN", "9007199254740992"])(
    "rejects invalid body budget %s",
    (bodyLimit) => {
      expect(Env({ ...required, BODY_LIMIT_BYTES: bodyLimit })).toBeInstanceOf(
        type.errors,
      );
    },
  );

  test.each(["0", "-1", "1.5", "NaN"])(
    "rejects invalid shutdown budget %s",
    (grace) => {
      expect(Env({ ...required, SHUTDOWN_GRACE_MS: grace })).toBeInstanceOf(
        type.errors,
      );
    },
  );

  test.each([
    "PORT",
    "PRIVATE_PORT",
    "MIN_APP_VERSION",
    "SHUTDOWN_GRACE_MS",
    "CONTROL_DB_URL",
  ])("requires %s", (key) => {
    const input = Object.fromEntries(
      Object.entries(required).filter(([name]) => name !== key),
    );
    expect(Env(input)).toBeInstanceOf(type.errors);
  });
});

describe("API app-version contract", () => {
  test.each(["0.0.0", "1.2.3", "10.0.12", "9007199254740991.0.0"])(
    "accepts exact numeric app version %s",
    (version) => {
      expect(AppVersion(version)).toBe(version);
    },
  );

  test.each([
    "1.2",
    "1.2.3.4",
    "v1.2.3",
    "01.2.3",
    "1.02.3",
    "1.2.03",
    "1.2.3-beta",
    "1.2.3+build",
    " 1.2.3",
    "1.2.3\n",
    "9007199254740992.0.0",
  ])("rejects invalid app version %s", (version) => {
    expect(AppVersion(version)).toBeInstanceOf(type.errors);
    expect(Env({ ...required, MIN_APP_VERSION: version })).toBeInstanceOf(
      type.errors,
    );
  });
});
