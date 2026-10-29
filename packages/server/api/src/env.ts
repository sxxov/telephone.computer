import { type } from "arktype";
import {
  CAPABILITY_SECRET_MIN_LENGTH,
  JOB_URL_MAX_LENGTH,
} from "@server/common/jobs/limits";
import { OPENAI_API_URL } from "@server/common/llm/openai";
import { isAbsolute } from "node:path";
import { parseBypassPhones } from "./billing/bypass-phones";
import { parseStoreProducts } from "./billing/products";
import {
  AUTH_SECRET_MIN_LENGTH,
  BODY_LIMIT_BYTES,
  SENTRY_ENVIRONMENT_MAX_LENGTH,
  STAGING_ENVIRONMENT,
} from "./limits";

export const AppVersion = type("string").narrow(
  (value: string) =>
    /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(value)?.[0] === value &&
    value.split(".").every((part) => Number.isSafeInteger(Number(part))),
);

const Port = type("string.numeric.parse").narrow(
  (value: number) => Number.isInteger(value) && value >= 0 && value <= 65535,
);
const PositiveInteger = type("string.numeric.parse").narrow(
  (value: number) => Number.isSafeInteger(value) && value > 0,
);
const SingleLine = type("string > 0").narrow((value) => !/[\r\n]/.test(value));
const Credential = type("string > 0").narrow(
  (value) => !/[\0\r\n]/.test(value),
);
const HTTPSOrigin = type("string.url")
  .atMostLength(JOB_URL_MAX_LENGTH)
  .narrow((value) => {
    const url = new URL(value);
    return (
      url.protocol === "https:" && url.username === "" && url.password === ""
    );
  });
// A provider's client ids as one comma-separated line: the audiences its identity tokens may be issued to.
// Empty leaves the provider off, as .env.example documents.
const ClientIds = type("string")
  .narrow(
    (value) =>
      value === "" ||
      value.split(",").every((id) => /^[A-Za-z0-9._-]{1,256}$/.test(id)),
  )
  .pipe((value) => (value === "" ? [] : value.split(",")));
// Where a provider publishes its signing keys: HTTPS, or plain HTTP on this machine for a local run.
const KeysUrl = type("string.url")
  .atMostLength(JOB_URL_MAX_LENGTH)
  .narrow((value) => {
    const url = new URL(value);
    const local =
      url.protocol === "http:" &&
      ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
    return (
      (url.protocol === "https:" || local) &&
      url.username === "" &&
      url.password === "" &&
      url.hash === ""
    );
  });
// The store products as one line of JSON (BP-01, C134): each store's product ids with the plan and slot they give.
// Empty, or unset, leaves both stores' billing off (C129): the owner creates the products (owner inputs).
const StoreProductsJson = type("string").narrow(
  (value) => parseStoreProducts(value) !== null,
);
// The staging plan bypass's allowlist (C150) as one line: `+<E.164>[=<plan>]` entries separated by commas. It is only
// read in staging: `Env` below refuses it anywhere else.
const StagingBypassPhones = type("string").narrow(
  (value) => parseBypassPhones(value) !== null,
);
// An app or package name: dot-separated words. Empty leaves the store off, as .env.example documents.
const AppId = type("''").or(
  type(/^[A-Za-z][A-Za-z0-9_-]*(?:\.[A-Za-z0-9_-]+)+$/).atMostLength(155),
);
// App Store Connect API key: its ten-character key id, its issuer id (a UUID) and the .p8 key's base64 body on one line.
const AppStoreKeyId = type("''").or(type(/^[A-Z0-9]{10}$/));
// Apple's issuer ids are UUID-shaped but not always valid UUIDs (the variant digit can be any hex digit).
const AppStoreIssuerId = type("''").or(
  type(/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i),
);
const AppStoreKeyBody = type("''").or(
  type(/^[A-Za-z0-9+/]+={0,2}$/).atMostLength(4096),
);
/** The fields of a Google service account's JSON key the Play Developer API adapter uses. */
export const PlayServiceAccount = type({
  client_email: "string.email",
  private_key: type("string > 0").atMostLength(8192),
  token_uri: "string.url",
});
export type PlayServiceAccount = typeof PlayServiceAccount.infer;
/** The service account in a JSON key on one line, or null when the text is not one. */
export function parsePlayServiceAccount(
  text: string,
): PlayServiceAccount | null {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
  const account = PlayServiceAccount(json);
  return account instanceof type.errors ? null : account;
}
// The service account's JSON key on one line; empty leaves Play off.
const PlayAccountJson = type("string").narrow(
  (value) => value === "" || parsePlayServiceAccount(value) !== null,
);
// The push endpoint URL the Pub/Sub subscription is set to (the audience of Google's token), and its service account.
const PubSubAudience = type("''").or(
  type("string.url").narrow((value) => {
    const url = new URL(value);
    return url.protocol === "https:" && url.username === "" && url.hash === "";
  }),
);
const PubSubAccount = type("''").or(type("string.email"));
const APPLE_KEYS_URL = "https://appleid.apple.com/auth/keys";
const GOOGLE_KEYS_URL = "https://www.googleapis.com/oauth2/v3/certs";
// An empty DSN leaves Sentry off, as .env.example documents.
const SentryDsn = type("''").or(
  type("string.url").narrow((value) => {
    const url = new URL(value);
    return (
      url.protocol === "https:" &&
      /^\w+$/.test(url.username) &&
      url.password === "" &&
      /\/\d+$/.test(url.pathname)
    );
  }),
);
const SentryEnvironment = type("string > 0")
  .atMostLength(SENTRY_ENVIRONMENT_MAX_LENGTH)
  .narrow((value) => !/[\s/]/.test(value) && value !== "None");
const PrivateOrigin = type("string.url")
  .atMostLength(JOB_URL_MAX_LENGTH)
  .narrow((value) => {
    const url = new URL(value);
    return (
      (url.protocol === "http:" || url.protocol === "https:") &&
      url.username === "" &&
      url.password === ""
    );
  });
// A worker's model endpoint: a directory URL, so the gateway resolves `responses` and `embeddings` under it.
const WorkerLlmUrl = type("string.url")
  .atMostLength(JOB_URL_MAX_LENGTH)
  .narrow((value) => {
    const url = new URL(value);
    return (
      (url.protocol === "http:" || url.protocol === "https:") &&
      url.username === "" &&
      url.password === "" &&
      url.pathname.endsWith("/") &&
      url.search === "" &&
      url.hash === ""
    );
  });
// Worker machines run a pinned image: a reference that ends in its sha256 digest.
const ImageDigest = SingleLine.narrow((value) =>
  /^[^\s@]+@sha256:[0-9a-f]{64}$/.test(value),
);
const FlyAppName = type(/^[a-z0-9][a-z0-9-]{0,62}$/);
const AbsolutePath = SingleLine.narrow((value) => isAbsolute(value));
const CapabilitySecret = SingleLine.atLeastLength(CAPABILITY_SECRET_MIN_LENGTH);
// An Ed25519 private key as one line of base64 PKCS#8 DER (48 bytes).
const Ed25519PrivateKey = type(/^[A-Za-z0-9+/]{64}$/);
const TenantProvider = type({
  TENANT_DB_PROVIDER: "'file'",
  TENANT_DB_FILE_ROOT: "string > 0",
}).or({
  TENANT_DB_PROVIDER: "'turso'",
  TURSO_ORGANIZATION: SingleLine,
  TURSO_GROUP: SingleLine,
  TURSO_GROUP_API_TOKEN: Credential,
});
// Without WORKER_MACHINES the machine manager does not run. Fly workers need their own model
// key, a restricted OpenAI project key (owner decision A); local workers fall back to OPENAI_API_KEY.
const WorkerMachines = type({ "WORKER_MACHINES?": "never" })
  .or({
    WORKER_MACHINES: "'fly'",
    FLY_API_TOKEN: Credential,
    FLY_WORKER_APP: FlyAppName,
    WORKER_IMAGE: ImageDigest,
    API_PRIVATE_URL: PrivateOrigin,
    JOB_CAPABILITY_SECRET: CapabilitySecret,
    WORKER_LLM_API_KEY: Credential,
  })
  .or({
    WORKER_MACHINES: "'local'",
    LOCAL_MACHINES_ROOT: AbsolutePath,
    LOCAL_WORKER_ENTRYPOINT: AbsolutePath,
    API_PRIVATE_URL: PrivateOrigin,
    JOB_CAPABILITY_SECRET: CapabilitySecret,
  });

// Invite emails (C137) go through the email provider (Resend first): a key needs the sender's address too, and
// neither turns the email off, which the API logs once at boot (invites still show in the invitee's app).
const EmailAddress = type("string.email").atMostLength(254);
const EmailSender = type({
  "EMAIL_API_KEY?": "never",
  "EMAIL_FROM?": "never",
}).or({
  EMAIL_API_KEY: Credential,
  EMAIL_FROM: SingleLine.atLeastLength(3),
});

// The staging plan bypass (C150) must never run anywhere else: a deployment that sets its list and is not staging does
// not start. (A refinement of the whole `Env` would drop the parsed fields, so this is a branch like the ones above.)
const StagingBypass = type({ "STAGING_PLAN_BYPASS_PHONES?": "never" }).or({
  SENTRY_ENVIRONMENT: `'${STAGING_ENVIRONMENT}'`,
  STAGING_PLAN_BYPASS_PHONES: StagingBypassPhones,
});

// Push capabilities go to the notification relay, so a signing key needs the relay's origin too: the API
// tells the relay when it revokes a device, and the relay revokes that device's registrations (M4b).
const PushRelay = type({
  "PUSH_CAPABILITY_SIGNING_KEY?": "never",
  "NOTIFICATION_RELAY_URL?": "never",
}).or({
  PUSH_CAPABILITY_SIGNING_KEY: Ed25519PrivateKey,
  NOTIFICATION_RELAY_URL: PrivateOrigin,
});

export const Env = type(
  {
    PORT: Port,
    PRIVATE_PORT: Port,
    // Unset binds the public listener on every interface, as in production.
    "PUBLIC_HOST?": "string > 0",
    PRIVATE_HOST: type("string > 0").default("127.0.0.1"),
    MIN_APP_VERSION: AppVersion,
    BODY_LIMIT_BYTES: PositiveInteger.default(String(BODY_LIMIT_BYTES)),
    SHUTDOWN_GRACE_MS: PositiveInteger,
    CONTROL_DB_URL: type("string > 0"),
    "CONTROL_DB_AUTH_TOKEN?": "string",
    AUTH_BASE_URL: HTTPSOrigin,
    AUTH_SECRET: SingleLine.atLeastLength(AUTH_SECRET_MIN_LENGTH),
    // The client ids Sign in with Apple tokens are issued to (the app's bundle id for the native prompt) and
    // Sign in with Google's (its web client id, and the iOS client id): owner inputs; empty turns the provider off.
    APPLE_CLIENT_IDS: ClientIds.default(""),
    GOOGLE_CLIENT_IDS: ClientIds.default(""),
    APPLE_JWKS_URL: KeysUrl.default(APPLE_KEYS_URL),
    GOOGLE_JWKS_URL: KeysUrl.default(GOOGLE_KEYS_URL),
    // Native store billing (C129; owner inputs). The products of the stores (`STORE_PRODUCTS`), and the app each
    // belongs to, turn a store on; the App Store Connect API key (all three values) and the Play service account let the API ask the
    // stores for a subscription's current state, and the Pub/Sub values let it accept Play's notifications.
    "APP_STORE_BUNDLE_ID?": AppId,
    "STORE_PRODUCTS?": StoreProductsJson,
    "APP_STORE_API_KEY_ID?": AppStoreKeyId,
    "APP_STORE_API_ISSUER_ID?": AppStoreIssuerId,
    "APP_STORE_API_KEY?": AppStoreKeyBody,
    "PLAY_PACKAGE_NAME?": AppId,
    "PLAY_SERVICE_ACCOUNT?": PlayAccountJson,
    "PLAY_PUBSUB_AUDIENCE?": PubSubAudience,
    "PLAY_PUBSUB_SERVICE_ACCOUNT?": PubSubAccount,
    // Whether test purchases (App Store sandbox, Play licence testers) are accepted; default true, because App
    // Review and TestFlight buy in the sandbox.
    "STORE_ALLOW_SANDBOX?": "'true' | 'false'",
    // Staging only (C150): the phone numbers whose testers create a Space without a store purchase. Set in any other
    // deployment, the API does not start.
    "STAGING_PLAN_BYPASS_PHONES?": StagingBypassPhones,
    // The API embeds memories for embed_backfill through the LLM gateway.
    OPENAI_API_KEY: Credential,
    TENANT_DB_PROVIDER: "'file' | 'turso'",
    "TENANT_DB_FILE_ROOT?": "string",
    "TURSO_ORGANIZATION?": "string",
    "TURSO_GROUP?": "string",
    "TURSO_GROUP_API_TOKEN?": "string",
    "SENTRY_DSN_API?": SentryDsn,
    SENTRY_ENVIRONMENT: SentryEnvironment.default("development"),
    "WORKER_MACHINES?": "'fly' | 'local'",
    "FLY_API_TOKEN?": "string",
    "FLY_WORKER_APP?": "string",
    "WORKER_IMAGE?": "string",
    "API_PRIVATE_URL?": "string",
    "JOB_CAPABILITY_SECRET?": "string",
    "LOCAL_MACHINES_ROOT?": "string",
    "LOCAL_WORKER_ENTRYPOINT?": "string",
    // Where workers call the model: OpenAI, or later an egress proxy that holds the key.
    WORKER_LLM_BASE_URL: WorkerLlmUrl.default(OPENAI_API_URL),
    "WORKER_LLM_API_KEY?": Credential,
    // Signs push capabilities for the notification relay, which holds the public key; unset turns the route off.
    "PUSH_CAPABILITY_SIGNING_KEY?": Ed25519PrivateKey,
    // The relay's origin the API reaches (its private network address on Fly, or a tunnel locally).
    "NOTIFICATION_RELAY_URL?": PrivateOrigin,
    // The email provider's API key and the From line ("telephone.computer <invites@example.com>") of invite
    // emails, and an optional reply-to address; owner inputs once the sending domain is verified.
    "EMAIL_API_KEY?": Credential,
    "EMAIL_FROM?": SingleLine.atLeastLength(3),
    "EMAIL_REPLY_TO?": EmailAddress,
  },
  "&",
  TenantProvider.and(WorkerMachines)
    .and(PushRelay)
    .and(EmailSender)
    .and(StagingBypass),
);
export type Env = typeof Env.infer;
