import { AppVersion, Env } from "@server/api/env";
import { type } from "arktype";
import { describe, expect, test } from "bun:test";
import { AUTH_TEST_ENV } from "../../support/auth-harness-env";
import { capabilityKeys } from "../../support/relay-keys";

const required = {
  ...AUTH_TEST_ENV,
  PORT: "0",
  PRIVATE_PORT: "0",
  MIN_APP_VERSION: "1.2.3",
  SHUTDOWN_GRACE_MS: "1000",
  CONTROL_DB_URL: "file:api-test.sqlite",
  TENANT_DB_FILE_ROOT: "tenant-test-root",
};

// What AUTH_TEST_ENV parses to: the client ids become lists, and the key sets take the providers' own URLs.
const parsedAuth = {
  ...AUTH_TEST_ENV,
  APPLE_CLIENT_IDS: [AUTH_TEST_ENV.APPLE_CLIENT_IDS],
  GOOGLE_CLIENT_IDS: [AUTH_TEST_ENV.GOOGLE_CLIENT_IDS],
  APPLE_JWKS_URL: "https://appleid.apple.com/auth/keys",
  GOOGLE_JWKS_URL: "https://www.googleapis.com/oauth2/v3/certs",
};

describe("API environment", () => {
  test("parses required settings and applies private-listener and body defaults", () => {
    expect(Env(required)).toEqual({
      ...parsedAuth,
      PORT: 0,
      PRIVATE_PORT: 0,
      PRIVATE_HOST: "127.0.0.1",
      MIN_APP_VERSION: "1.2.3",
      BODY_LIMIT_BYTES: 1024 * 1024,
      SHUTDOWN_GRACE_MS: 1000,
      CONTROL_DB_URL: "file:api-test.sqlite",
      TENANT_DB_FILE_ROOT: "tenant-test-root",
      SENTRY_ENVIRONMENT: "development",
      WORKER_LLM_BASE_URL: "https://api.openai.com/v1/",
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
      ...parsedAuth,
      PORT: 65535,
      PRIVATE_PORT: 8081,
      PRIVATE_HOST: "localhost",
      MIN_APP_VERSION: "1.2.3",
      BODY_LIMIT_BYTES: 32,
      SHUTDOWN_GRACE_MS: 1000,
      CONTROL_DB_URL: "file:api-test.sqlite",
      TENANT_DB_FILE_ROOT: "tenant-test-root",
      SENTRY_ENVIRONMENT: "development",
      WORKER_LLM_BASE_URL: "https://api.openai.com/v1/",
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
    "TENANT_DB_PROVIDER",
    "TENANT_DB_FILE_ROOT",
    "AUTH_BASE_URL",
    "AUTH_SECRET",
  ])("requires %s", (key) => {
    const input = Object.fromEntries(
      Object.entries(required).filter(([name]) => name !== key),
    );
    expect(Env(input)).toBeInstanceOf(type.errors);
  });

  test.each(["", "sqlite", "TURSO"])(
    "rejects unknown tenant provider %s",
    (provider) => {
      expect(Env({ ...required, TENANT_DB_PROVIDER: provider })).toBeInstanceOf(
        type.errors,
      );
    },
  );

  test("hosted provider requires all routing and management settings", () => {
    const hosted = {
      ...required,
      TENANT_DB_PROVIDER: "turso",
      TURSO_ORGANIZATION: "synthetic-org",
      TURSO_GROUP: "synthetic-group",
      TURSO_GROUP_API_TOKEN: "synthetic-management-token",
    };
    expect(
      Env(
        Object.fromEntries(
          Object.entries(hosted).filter(
            ([name]) => name !== "TENANT_DB_FILE_ROOT",
          ),
        ),
      ),
    ).not.toBeInstanceOf(type.errors);
    for (const key of [
      "TURSO_ORGANIZATION",
      "TURSO_GROUP",
      "TURSO_GROUP_API_TOKEN",
    ]) {
      expect(
        Env(
          Object.fromEntries(
            Object.entries(hosted).filter(([name]) => name !== key),
          ),
        ),
      ).toBeInstanceOf(type.errors);
    }
  });

  test("hosted routing configuration accepts required single-line values without database-name constraints", () => {
    const hosted = {
      ...required,
      TENANT_DB_PROVIDER: "turso",
      TURSO_ORGANIZATION: `Synthetic_Organization.${"X".repeat(64)}`,
      TURSO_GROUP: `Synthetic_Group.${"Y".repeat(64)}`,
      TURSO_GROUP_API_TOKEN: "synthetic-management-token",
    };
    const parsed = Env.assert(hosted);
    expect(parsed.TURSO_ORGANIZATION).toBe(hosted.TURSO_ORGANIZATION);
    expect(parsed.TURSO_GROUP).toBe(hosted.TURSO_GROUP);
    for (const key of ["TURSO_ORGANIZATION", "TURSO_GROUP"] as const) {
      for (const value of ["", "synthetic\nvalue", "synthetic\rvalue"])
        expect(Env({ ...hosted, [key]: value })).toBeInstanceOf(type.errors);
    }
  });

  test.each([{ AUTH_BASE_URL: "http://localhost" }, { AUTH_SECRET: "short" }])(
    "rejects unsafe auth settings %#",
    (settings) => {
      expect(Env({ ...required, ...settings })).toBeInstanceOf(type.errors);
    },
  );

  test("client ids are lists, empty by default, which leaves the provider off", () => {
    const withoutIds = Object.fromEntries(
      Object.entries(required).filter(
        ([name]) => !["APPLE_CLIENT_IDS", "GOOGLE_CLIENT_IDS"].includes(name),
      ),
    );
    expect(Env.assert(withoutIds)).toMatchObject({
      APPLE_CLIENT_IDS: [],
      GOOGLE_CLIENT_IDS: [],
    });
    expect(
      Env.assert({ ...required, APPLE_CLIENT_IDS: "", GOOGLE_CLIENT_IDS: "" }),
    ).toMatchObject({ APPLE_CLIENT_IDS: [], GOOGLE_CLIENT_IDS: [] });
    expect(
      Env.assert({
        ...required,
        GOOGLE_CLIENT_IDS:
          "web.apps.googleusercontent.com,ios.apps.googleusercontent.com",
      }),
    ).toMatchObject({
      GOOGLE_CLIENT_IDS: [
        "web.apps.googleusercontent.com",
        "ios.apps.googleusercontent.com",
      ],
    });
  });

  test.each(["a,,b", ",a", "a,", " a", "a b", "a\nb", "x".repeat(257)])(
    "rejects client ids %j",
    (ids) => {
      expect(Env({ ...required, APPLE_CLIENT_IDS: ids })).toBeInstanceOf(
        type.errors,
      );
      expect(Env({ ...required, GOOGLE_CLIENT_IDS: ids })).toBeInstanceOf(
        type.errors,
      );
    },
  );

  test("key set URLs are HTTPS, or plain HTTP on this machine for a local run", () => {
    for (const url of [
      "https://keys.example/jwks",
      "http://127.0.0.1:8123/keys",
      "http://localhost:8123/keys",
    ])
      expect(
        Env.assert({ ...required, APPLE_JWKS_URL: url, GOOGLE_JWKS_URL: url }),
      ).toMatchObject({ APPLE_JWKS_URL: url, GOOGLE_JWKS_URL: url });
    for (const url of [
      "http://keys.example/jwks",
      "https://user:pass@keys.example/jwks",
      "ftp://keys.example/jwks",
      "not a url",
      "",
    ]) {
      expect(Env({ ...required, APPLE_JWKS_URL: url })).toBeInstanceOf(
        type.errors,
      );
      expect(Env({ ...required, GOOGLE_JWKS_URL: url })).toBeInstanceOf(
        type.errors,
      );
    }
  });

  test("accepts an optional or empty Sentry DSN and a named environment", () => {
    const dsn = "https://0123456789abcdef@o1.ingest.sentry.example/42";
    expect(
      Env.assert({
        ...required,
        SENTRY_DSN_API: dsn,
        SENTRY_ENVIRONMENT: "production",
      }),
    ).toMatchObject({ SENTRY_DSN_API: dsn, SENTRY_ENVIRONMENT: "production" });
    expect(Env.assert({ ...required, SENTRY_DSN_API: "" })).toMatchObject({
      SENTRY_DSN_API: "",
    });
  });

  test.each([
    { SENTRY_DSN_API: "not a url" },
    { SENTRY_DSN_API: "http://0123456789abcdef@o1.ingest.sentry.example/42" },
    { SENTRY_DSN_API: "https://o1.ingest.sentry.example/42" },
    { SENTRY_DSN_API: "https://public-key@o1.ingest.sentry.example/42" },
    {
      SENTRY_DSN_API:
        "https://0123456789abcdef:secret@o1.ingest.sentry.example/42",
    },
    { SENTRY_DSN_API: "https://0123456789abcdef@o1.ingest.sentry.example/" },
    { SENTRY_ENVIRONMENT: "" },
    { SENTRY_ENVIRONMENT: "None" },
    { SENTRY_ENVIRONMENT: "staging/eu" },
    { SENTRY_ENVIRONMENT: "two words" },
    { SENTRY_ENVIRONMENT: "x".repeat(65) },
  ])("rejects invalid Sentry setting %#", (settings) => {
    expect(Env({ ...required, ...settings })).toBeInstanceOf(type.errors);
  });
});

describe("worker model endpoint", () => {
  const fly = {
    ...required,
    WORKER_MACHINES: "fly",
    FLY_API_TOKEN: "fly-token",
    FLY_WORKER_APP: "telephone-computer-workers",
    WORKER_IMAGE: `registry.fly.io/workers@sha256:${"a".repeat(64)}`,
    API_PRIVATE_URL: "http://127.0.0.1:8081",
    JOB_CAPABILITY_SECRET: "c".repeat(32),
  };

  test("fly workers need their own restricted model key; local workers may use the API's", () => {
    expect(Env(fly)).toBeInstanceOf(type.errors);
    expect(Env({ ...fly, WORKER_LLM_API_KEY: "sk-worker" })).toMatchObject({
      WORKER_LLM_API_KEY: "sk-worker",
      WORKER_LLM_BASE_URL: "https://api.openai.com/v1/",
    });
    expect(
      Env({
        ...required,
        WORKER_MACHINES: "local",
        LOCAL_MACHINES_ROOT: "/machines",
        LOCAL_WORKER_ENTRYPOINT: "/worker/main.ts",
        API_PRIVATE_URL: "http://127.0.0.1:8081",
        JOB_CAPABILITY_SECRET: "c".repeat(32),
      }),
    ).not.toBeInstanceOf(type.errors);
  });

  test.each([
    "https://api.openai.com/v1",
    "https://key:secret@api.openai.com/v1/",
    "ftp://proxy.internal/v1/",
    "https://proxy.internal/v1/?key=1",
  ])("rejects worker model endpoint %s", (url) => {
    expect(Env({ ...required, WORKER_LLM_BASE_URL: url })).toBeInstanceOf(
      type.errors,
    );
  });
});

describe("API monthly LLM budget", () => {
  test("is unlimited when unset or empty, as staging leaves it (C133)", () => {
    expect(Env(required)).not.toHaveProperty("LLM_BUDGET_USD");
    expect(Env({ ...required, LLM_BUDGET_USD: "" })).toMatchObject({
      LLM_BUDGET_USD: undefined,
    });
  });

  test.each([
    ["25", 25],
    ["12.5", 12.5],
    ["0.000001", 0.000001],
    ["30.123456", 30.123456],
  ])("reads %s as US dollars", (text, dollars) => {
    expect(Env({ ...required, LLM_BUDGET_USD: text })).toMatchObject({
      LLM_BUDGET_USD: dollars,
    });
  });

  test.each([
    "0",
    "0.0",
    "-1",
    "+5",
    "1e3",
    "abc",
    "$5",
    " 5",
    "1.1234567",
    "1.",
  ])(
    "rejects %p, which is not a positive dollar amount with at most six decimals",
    (text) => {
      expect(Env({ ...required, LLM_BUDGET_USD: text })).toBeInstanceOf(
        type.errors,
      );
    },
  );
});

describe("API push capability key", () => {
  const relay = {
    NOTIFICATION_RELAY_URL: "http://notification-relay.internal:8080",
  };

  test("accepts one line of base64 PKCS#8 DER for an Ed25519 key, or none", () => {
    const signingKey = capabilityKeys().signingKey;
    expect(
      Env({ ...required, ...relay, PUSH_CAPABILITY_SIGNING_KEY: signingKey }),
    ).toMatchObject({ PUSH_CAPABILITY_SIGNING_KEY: signingKey, ...relay });
    expect(Env(required)).not.toHaveProperty("PUSH_CAPABILITY_SIGNING_KEY");
    for (const value of ["", signingKey.slice(1), `${signingKey}\n`])
      expect(
        Env({ ...required, ...relay, PUSH_CAPABILITY_SIGNING_KEY: value }),
      ).toBeInstanceOf(type.errors);
  });

  test("needs the relay's origin with the key, so revoked devices' registrations can be revoked (M4b)", () => {
    const signingKey = capabilityKeys().signingKey;
    expect(
      Env({ ...required, PUSH_CAPABILITY_SIGNING_KEY: signingKey }),
    ).toBeInstanceOf(type.errors);
    expect(Env({ ...required, ...relay })).toBeInstanceOf(type.errors);
    for (const origin of [
      "ftp://relay.example",
      "https://user:secret@relay.example",
      "relay.example",
    ])
      expect(
        Env({
          ...required,
          PUSH_CAPABILITY_SIGNING_KEY: signingKey,
          NOTIFICATION_RELAY_URL: origin,
        }),
      ).toBeInstanceOf(type.errors);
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
