import { type } from "arktype";
import {
  CAPABILITY_SECRET_MIN_LENGTH,
  JOB_URL_MAX_LENGTH,
} from "@server/common/jobs/limits";
import { isAbsolute } from "node:path";
import addressparser from "nodemailer/lib/addressparser";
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
const SMTPCredential = type("string > 0").narrow(
  (value) => !/[\0\r\n]/.test(value),
);
const SMTPHost = type("string > 0").narrow((value) => !/\s/.test(value));
const MailboxAddress = type("string.email");
const FromMailbox = SingleLine.narrow((value) => {
  const addresses = addressparser(value, { flatten: true });
  return addresses.length === 1 && MailboxAddress.allows(addresses[0]?.address);
});
const HTTPSOrigin = type("string.url")
  .atMostLength(JOB_URL_MAX_LENGTH)
  .narrow((value) => {
    const url = new URL(value);
    return (
      url.protocol === "https:" && url.username === "" && url.password === ""
    );
  });
const SMTPPort = Port.narrow((value) => value > 0);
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
// Worker machines run a pinned image: a reference that ends in its sha256 digest.
const ImageDigest = SingleLine.narrow((value) =>
  /^[^\s@]+@sha256:[0-9a-f]{64}$/.test(value),
);
const FlyAppName = type(/^[a-z0-9][a-z0-9-]{0,62}$/);
const AbsolutePath = SingleLine.narrow((value) => isAbsolute(value));
const CapabilitySecret = SingleLine.atLeastLength(CAPABILITY_SECRET_MIN_LENGTH);
const TenantProvider = type({
  TENANT_DB_PROVIDER: "'file'",
  TENANT_DB_FILE_ROOT: "string > 0",
}).or({
  TENANT_DB_PROVIDER: "'turso'",
  TURSO_ORGANIZATION: SingleLine,
  TURSO_GROUP: SingleLine,
  TURSO_GROUP_API_TOKEN: SMTPCredential,
});
// Without WORKER_MACHINES the machine manager does not run.
const WorkerMachines = type({ "WORKER_MACHINES?": "never" })
  .or({
    WORKER_MACHINES: "'fly'",
    FLY_API_TOKEN: SMTPCredential,
    FLY_WORKER_APP: FlyAppName,
    WORKER_IMAGE: ImageDigest,
    API_PRIVATE_URL: PrivateOrigin,
    JOB_CAPABILITY_SECRET: CapabilitySecret,
  })
  .or({
    WORKER_MACHINES: "'local'",
    LOCAL_MACHINES_ROOT: AbsolutePath,
    LOCAL_WORKER_ENTRYPOINT: AbsolutePath,
    API_PRIVATE_URL: PrivateOrigin,
    JOB_CAPABILITY_SECRET: CapabilitySecret,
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
    SMTP_HOST: SMTPHost,
    SMTP_PORT: SMTPPort,
    SMTP_TLS_MODE: "'implicit_tls' | 'starttls'",
    SMTP_USER: SMTPCredential,
    SMTP_PASSWORD: SMTPCredential,
    AUTH_EMAIL_FROM: FromMailbox,
    // The API embeds memories for embed_backfill through the LLM gateway.
    OPENAI_API_KEY: SMTPCredential,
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
  },
  "&",
  TenantProvider.and(WorkerMachines),
);
export type Env = typeof Env.infer;
