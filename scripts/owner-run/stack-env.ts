import { type } from "arktype";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { capabilityKeys } from "../../tests/support/relay-keys";

// Where the owner-run stack (scripts/owner-run-stack.ts) gets its configuration. The owner's inputs are read
// from the main checkout's .env and .secrets/ into this process's memory and handed to the child processes
// that need them; none is printed, logged or written to a tracked file.

/** What the stack needs from the owner. */
type OwnerInputs = {
  /** The OpenAI key for the API and, through the local pool, for the worker machines (C81). */
  openAiKey: string;
  /** The Google client ids Sign in with Google tokens are issued to (GOOGLE_CLIENT_IDS), comma-separated. */
  googleClientIds: string;
  /** The Firebase service account key as one line of JSON (FCM_SERVICE_ACCOUNT), for the relay. */
  fcmServiceAccount: string;
};

const FcmAccount = type({
  type: "'service_account'",
  project_id: "string > 0",
  client_email: "string.email",
  private_key: "string > 0",
  token_uri: "string.url",
});

/** The keys of a `.env` file: `KEY=value` lines, optionally quoted; comments and blank lines are skipped. */
export function parseEnvFile(text: string): Record<string, string> {
  const values: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line);
    if (match === null) continue;
    const raw = (match[2] ?? "").trim();
    const quoted = /^(["'])(.*)\1$/.exec(raw);
    values[match[1] ?? ""] = quoted === null ? raw : (quoted[2] ?? "");
  }
  return values;
}

/**
 * The owner's inputs, or an error naming the key or file that is missing or wrong (never its value).
 */
export function readOwnerInputs(
  envFile: string,
  secretsDir: string,
): OwnerInputs {
  const env = parseEnvFile(readFileSync(envFile, "utf8"));
  const openAiKey = env.OPENAI_API_KEY ?? "";
  const googleClientIds = env.GOOGLE_CLIENT_IDS ?? "";
  if (openAiKey === "") throw new Error(`OPENAI_API_KEY is not in ${envFile}`);
  if (googleClientIds === "")
    throw new Error(`GOOGLE_CLIENT_IDS is not in ${envFile}`);
  const fcmServiceAccount = readFcmServiceAccount(secretsDir);
  return { openAiKey, googleClientIds, fcmServiceAccount };
}

/** The Firebase service account key in `<secretsDir>/google-fcm-service-account-key.json`, as the one line the relay takes. */
export function readFcmServiceAccount(secretsDir: string): string {
  const keyFile = join(secretsDir, "google-fcm-service-account-key.json");
  const key: unknown = JSON.parse(readFileSync(keyFile, "utf8"));
  if (FcmAccount(key) instanceof type.errors)
    throw new Error(`${keyFile} is not a Firebase service account key`);
  return JSON.stringify(key);
}

const LocalSecrets = type({
  authSecret: "string",
  jobCapabilitySecret: "string",
  pushSigningKey: "string",
  pushPublicKey: "string",
});
type LocalSecrets = typeof LocalSecrets.infer;
const SECRET_BYTES = 32;

/**
 * The stack's own secrets: session signing, job capabilities and the push capability key pair. They are made
 * once and kept in `<root>/local-secrets.json` (owner-only), so a restarted stack keeps sessions and the relay
 * keeps trusting the API.
 */
export function loadLocalSecrets(root: string): LocalSecrets {
  const path = join(root, "local-secrets.json");
  if (existsSync(path))
    return LocalSecrets.assert(JSON.parse(readFileSync(path, "utf8")));
  const keys = capabilityKeys();
  const secrets: LocalSecrets = {
    authSecret: randomBytes(SECRET_BYTES).toString("hex"),
    jobCapabilitySecret: randomBytes(SECRET_BYTES).toString("hex"),
    pushSigningKey: keys.signingKey,
    pushPublicKey: keys.publicKey,
  };
  writeFileSync(path, JSON.stringify(secrets), { mode: 0o600 });
  chmodSync(path, 0o600);
  return secrets;
}

/** The worker entrypoint the local machines run, as the API is told it and as a worker's command line shows it. */
export function workerEntrypoint(repository: string): string {
  return join(repository, "packages/server/ingest-worker/src/main.ts");
}

/** The app's version (app.config.ts); older builds are told to update. */
const MIN_APP_VERSION = "0.1.0";
const SHUTDOWN_GRACE_MS = "5000";

type ApiEnvInput = {
  root: string;
  port: number;
  relayPort: number;
  repository: string;
  inputs: OwnerInputs;
  secrets: LocalSecrets;
};

/**
 * The real API's environment: the real OpenAI endpoint and key (no redirect, no fake model), Sign in with
 * Google against Google's published keys for the owner's client ids (no fake key set, no seeded user, Apple
 * off), local worker machines that call OpenAI with the same key, and push capabilities for the relay.
 */
export function ownerApiEnv(input: r<ApiEnvInput>): Record<string, string> {
  const { root, port, relayPort, inputs, secrets } = input;
  return {
    PATH: process.env.PATH ?? "",
    HOME: process.env.HOME ?? "",
    PORT: String(port),
    PUBLIC_HOST: "127.0.0.1",
    PRIVATE_PORT: String(port + 1),
    PRIVATE_HOST: "127.0.0.1",
    MIN_APP_VERSION,
    SHUTDOWN_GRACE_MS,
    CONTROL_DB_URL: `file://${join(root, "control.db")}`,
    TENANT_DB_PROVIDER: "file",
    TENANT_DB_FILE_ROOT: join(root, "tenants"),
    // The app sends its own origin (expo-origin), so the auth origin is only a well-formed HTTPS origin.
    AUTH_BASE_URL: `https://127.0.0.1:${port}`,
    AUTH_SECRET: secrets.authSecret,
    GOOGLE_CLIENT_IDS: inputs.googleClientIds,
    OPENAI_API_KEY: inputs.openAiKey,
    WORKER_MACHINES: "local",
    LOCAL_MACHINES_ROOT: join(root, "machines"),
    LOCAL_WORKER_ENTRYPOINT: workerEntrypoint(input.repository),
    API_PRIVATE_URL: `http://127.0.0.1:${port + 1}`,
    JOB_CAPABILITY_SECRET: secrets.jobCapabilitySecret,
    PUSH_CAPABILITY_SIGNING_KEY: secrets.pushSigningKey,
    NOTIFICATION_RELAY_URL: `http://127.0.0.1:${relayPort}`,
  };
}
