import { type } from "arktype";
import {
  CAPABILITY_SECRET_MIN_LENGTH,
  JOB_URL_MAX_LENGTH,
} from "@server/common/jobs/limits";
import { OPENAI_API_URL } from "@server/common/llm/openai";
import { isAbsolute } from "node:path";
import {
  AUTH_SECRET_MIN_LENGTH,
  BODY_LIMIT_BYTES,
  SENTRY_ENVIRONMENT_MAX_LENGTH,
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
  },
  "&",
  TenantProvider.and(WorkerMachines).and(PushRelay),
);
export type Env = typeof Env.infer;
