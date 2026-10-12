import { type } from "arktype";
import { JOB_URL_MAX_LENGTH } from "@server/common/jobs/limits";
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

export const Env = type(
  {
    PORT: Port,
    PRIVATE_PORT: Port,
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
    TENANT_DB_PROVIDER: "'file' | 'turso'",
    "TENANT_DB_FILE_ROOT?": "string",
    "TURSO_ORGANIZATION?": "string",
    "TURSO_GROUP?": "string",
    "TURSO_GROUP_API_TOKEN?": "string",
    "SENTRY_DSN_API?": SentryDsn,
    SENTRY_ENVIRONMENT: SentryEnvironment.default("development"),
  },
  "&",
  type({
    TENANT_DB_PROVIDER: "'file'",
    TENANT_DB_FILE_ROOT: "string > 0",
  }).or({
    TENANT_DB_PROVIDER: "'turso'",
    TURSO_ORGANIZATION: SingleLine,
    TURSO_GROUP: SingleLine,
    TURSO_GROUP_API_TOKEN: SMTPCredential,
  }),
);
export type Env = typeof Env.infer;
