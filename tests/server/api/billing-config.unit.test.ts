import { createStoreVerifiers } from "@server/api/billing";
import { Env } from "@server/api/env";
import { systemClock } from "@server/common/platform/clock";
import { createLogger } from "@server/common/platform/logger";
import { type } from "arktype";
import { describe, expect, test } from "bun:test";
import { createLocalJWKSet } from "jose";
import { AUTH_TEST_ENV } from "../../support/auth-harness-env";
import { FAKE_JWKS } from "../../support/fake-provider";
import { APPLE_FIXTURE_ROOT } from "../../support/store-apple";

const base = {
  ...AUTH_TEST_ENV,
  PORT: "0",
  PRIVATE_PORT: "0",
  MIN_APP_VERSION: "1.2.3",
  SHUTDOWN_GRACE_MS: "1000",
  CONTROL_DB_URL: "file:api-test.sqlite",
  TENANT_DB_FILE_ROOT: "tenant-test-root",
};
const ACCOUNT = JSON.stringify({
  client_email: "play@example-project.iam.gserviceaccount.com",
  private_key: "-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----\n",
  token_uri: "https://oauth2.googleapis.com/token",
});
const KEY_BODY = "A".repeat(200);
const ISSUER = "57246542-96fe-1a63-e053-0824d011072a";
const logger = createLogger({ service: "test", strict: true, sink: () => {} });

function parse(extra: r<Record<string, string>>) {
  const env = Env({ ...base, ...extra });
  if (env instanceof type.errors) throw new Error(env.summary);
  return env;
}
function verifiers(extra: r<Record<string, string>>) {
  return createStoreVerifiers({
    env: parse(extra),
    appleRoots: [APPLE_FIXTURE_ROOT],
    googleKeys: createLocalJWKSet(FAKE_JWKS),
    clock: systemClock,
    logger,
    request: () => Promise.reject(new Error("no network in this test")),
  });
}
const APPLE = {
  APP_STORE_BUNDLE_ID: "computer.telephone.messenger",
  APP_STORE_PRODUCT_IDS: "space.monthly,space.yearly",
};
const PLAY = {
  PLAY_PACKAGE_NAME: "computer.telephone.messenger",
  PLAY_PRODUCT_IDS: "space",
  PLAY_SERVICE_ACCOUNT: ACCOUNT,
};

describe("store billing settings", () => {
  test("a store with no product ids is off, and the empty values .env.example lists parse", () => {
    expect(verifiers({})).toEqual({
      apple: undefined,
      google: undefined,
      pubsub: undefined,
    });
    const empty = {
      APP_STORE_BUNDLE_ID: "",
      APP_STORE_PRODUCT_IDS: "",
      APP_STORE_API_KEY_ID: "",
      APP_STORE_API_ISSUER_ID: "",
      APP_STORE_API_KEY: "",
      PLAY_PACKAGE_NAME: "",
      PLAY_PRODUCT_IDS: "",
      PLAY_SERVICE_ACCOUNT: "",
      PLAY_PUBSUB_AUDIENCE: "",
      PLAY_PUBSUB_SERVICE_ACCOUNT: "",
      STORE_ALLOW_SANDBOX: "true",
    };
    expect(verifiers(empty)).toEqual({
      apple: undefined,
      google: undefined,
      pubsub: undefined,
    });
  });

  test("each store turns on with its product ids and its app, the Pub/Sub check with its two values", () => {
    const apple = verifiers(APPLE);
    expect(apple.apple).toBeDefined();
    expect(apple.google).toBeUndefined();
    const play = verifiers({
      ...PLAY,
      PLAY_PUBSUB_AUDIENCE: "https://api.example.test/webhooks/google-play",
      PLAY_PUBSUB_SERVICE_ACCOUNT:
        "pusher@example-project.iam.gserviceaccount.com",
    });
    expect(play.google).toBeDefined();
    expect(play.pubsub).toBeDefined();
    expect(verifiers(PLAY).pubsub).toBeUndefined();
    expect(
      verifiers({
        ...APPLE,
        APP_STORE_API_KEY_ID: "ABCDE12345",
        APP_STORE_API_ISSUER_ID: ISSUER,
        APP_STORE_API_KEY: KEY_BODY,
      }).apple,
    ).toBeDefined();
  });

  test.each([
    [
      "product ids without the app",
      { APP_STORE_PRODUCT_IDS: "space.monthly" },
      "store_billing_app_store_incomplete",
    ],
    [
      "part of the App Store API key",
      { ...APPLE, APP_STORE_API_KEY_ID: "ABCDE12345" },
      "store_billing_app_store_api_incomplete",
    ],
    [
      "Play product ids without a service account",
      {
        PLAY_PACKAGE_NAME: "computer.telephone.messenger",
        PLAY_PRODUCT_IDS: "space",
      },
      "store_billing_play_incomplete",
    ],
    [
      "Play product ids without the package",
      { PLAY_PRODUCT_IDS: "space", PLAY_SERVICE_ACCOUNT: ACCOUNT },
      "store_billing_play_incomplete",
    ],
    [
      "one of the Pub/Sub values",
      { ...PLAY, PLAY_PUBSUB_AUDIENCE: "https://api.example.test/hook" },
      "store_billing_pubsub_incomplete",
    ],
  ] as const)("refuses %s at startup", (_name, extra, code) => {
    expect(() => verifiers(extra)).toThrow(code);
  });

  test.each([
    ["a product id with a space", { APP_STORE_PRODUCT_IDS: "space monthly" }],
    ["a bundle id that is one word", { APP_STORE_BUNDLE_ID: "messenger" }],
    ["a key id of the wrong length", { APP_STORE_API_KEY_ID: "ABC" }],
    ["an issuer id that is not a UUID", { APP_STORE_API_ISSUER_ID: "issuer" }],
    ["a service account that is not JSON", { PLAY_SERVICE_ACCOUNT: "{nope" }],
    [
      "a service account missing its key",
      { PLAY_SERVICE_ACCOUNT: JSON.stringify({ client_email: "a@b.example" }) },
    ],
    [
      "an audience that is not HTTPS",
      { PLAY_PUBSUB_AUDIENCE: "http://api.example.test/hook" },
    ],
    ["a sandbox flag that is not a boolean", { STORE_ALLOW_SANDBOX: "maybe" }],
  ] as const)("rejects %s", (_name, extra) => {
    expect(Env({ ...base, ...extra })).toBeInstanceOf(type.errors);
  });
});
