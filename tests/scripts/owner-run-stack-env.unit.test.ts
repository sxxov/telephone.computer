import { Env } from "@server/api/env";
import { OPENAI_API_URL } from "@server/common/llm/openai";
import { loadEnv } from "@server/common/platform/env";
import { afterEach, expect, test } from "bun:test";
import { mkdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  loadLocalSecrets,
  ownerApiEnv,
  readOwnerInputs,
  workerEntrypoint,
} from "../../scripts/owner-run/stack-env";
import { makeTempDir } from "../support/tmp";

const GOOGLE_KEYS = "https://www.googleapis.com/oauth2/v3/certs";
const SERVICE_ACCOUNT = {
  type: "service_account",
  project_id: "synthetic-project",
  client_email: "sender@synthetic-project.iam.gserviceaccount.com",
  private_key:
    "-----BEGIN PRIVATE KEY-----\nsynthetic\n-----END PRIVATE KEY-----\n",
  token_uri: "https://oauth2.googleapis.com/token",
};

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true });
});

/** An owner's `.env` and `.secrets/` with synthetic values; `env` is the `.env` text. */
async function ownerFiles(env: string, key: unknown = SERVICE_ACCOUNT) {
  const root = await makeTempDir("owner-run-env-");
  roots.push(root);
  const secrets = join(root, "secrets");
  mkdirSync(secrets);
  writeFileSync(join(root, ".env"), env);
  writeFileSync(
    join(secrets, "google-fcm-service-account-key.json"),
    JSON.stringify(key, null, 2),
  );
  return { root, envFile: join(root, ".env"), secrets };
}

const ENV_TEXT = [
  "# comments and blank lines are skipped",
  "",
  "OPENAI_API_KEY=sk-synthetic-key",
  'GOOGLE_CLIENT_IDS="web-1.apps.googleusercontent.com,ios-1.apps.googleusercontent.com"',
  "export EXPO_PUBLIC_UNUSED='quoted'",
].join("\n");

test("the owner's inputs come from .env and the Firebase key, which becomes one line", async () => {
  const files = await ownerFiles(ENV_TEXT);
  const inputs = readOwnerInputs(files.envFile, files.secrets);
  expect(inputs.openAiKey).toBe("sk-synthetic-key");
  expect(inputs.googleClientIds).toBe(
    "web-1.apps.googleusercontent.com,ios-1.apps.googleusercontent.com",
  );
  expect(inputs.fcmServiceAccount).not.toContain("\n");
  expect(JSON.parse(inputs.fcmServiceAccount)).toEqual(SERVICE_ACCOUNT);
});

test("a missing input is reported by name, never by value", async () => {
  const noGoogle = await ownerFiles("OPENAI_API_KEY=sk-secret-value-1");
  expect(() => readOwnerInputs(noGoogle.envFile, noGoogle.secrets)).toThrow(
    "GOOGLE_CLIENT_IDS is not in",
  );
  const noOpenAi = await ownerFiles("GOOGLE_CLIENT_IDS=web-1");
  expect(() => readOwnerInputs(noOpenAi.envFile, noOpenAi.secrets)).toThrow(
    "OPENAI_API_KEY is not in",
  );
  const wrongKey = await ownerFiles(ENV_TEXT, {
    type: "service_account",
    private_key: "sk-secret-value-2",
  });
  let message = "";
  try {
    readOwnerInputs(wrongKey.envFile, wrongKey.secrets);
  } catch (error) {
    message = (error as Error).message;
  }
  expect(message).toContain("is not a Firebase service account key");
  expect(message).not.toContain("sk-secret-value-2");
});

test("the stack's own secrets are made once and kept owner-only", async () => {
  const files = await ownerFiles(ENV_TEXT);
  const first = loadLocalSecrets(files.root);
  expect(statSync(join(files.root, "local-secrets.json")).mode & 0o777).toBe(
    0o600,
  );
  expect(loadLocalSecrets(files.root)).toEqual(first);
  expect(first.authSecret).toHaveLength(64);
});

test("the API's environment is the real one: it passes the API's schema with OpenAI, Google's keys and no fake", async () => {
  const files = await ownerFiles(ENV_TEXT);
  const inputs = readOwnerInputs(files.envFile, files.secrets);
  const root = join(files.root, "stack");
  const repository = "/work/telephone.computer/";
  const env = ownerApiEnv({
    root,
    port: 8787,
    relayPort: 8790,
    repository,
    inputs,
    secrets: loadLocalSecrets(files.root),
  });
  const parsed = loadEnv(Env, env);
  expect(parsed.PORT).toBe(8787);
  expect(parsed.PRIVATE_PORT).toBe(8788);
  expect(parsed.PUBLIC_HOST).toBe("127.0.0.1");
  expect(parsed.OPENAI_API_KEY).toBe("sk-synthetic-key");
  expect(parsed.GOOGLE_CLIENT_IDS).toEqual([
    "web-1.apps.googleusercontent.com",
    "ios-1.apps.googleusercontent.com",
  ]);
  // Google's published keys, Apple off, workers on OpenAI itself.
  expect(parsed.GOOGLE_JWKS_URL).toBe(GOOGLE_KEYS);
  expect(parsed.APPLE_CLIENT_IDS).toEqual([]);
  expect(parsed.WORKER_LLM_BASE_URL).toBe(OPENAI_API_URL);
  expect(parsed.WORKER_LLM_API_KEY).toBeUndefined();
  expect(parsed.WORKER_MACHINES).toBe("local");
  if (parsed.WORKER_MACHINES !== "local") throw new Error("not local");
  expect(parsed.LOCAL_WORKER_ENTRYPOINT).toBe(workerEntrypoint(repository));
  expect(parsed.NOTIFICATION_RELAY_URL).toBe("http://127.0.0.1:8790");
  // Nothing redirects OpenAI, fakes a provider's keys or turns Sentry or billing on.
  for (const key of [
    "OPENAI_REDIRECT_URL",
    "APPLE_JWKS_URL",
    "SENTRY_DSN_API",
    "PLAY_SERVICE_ACCOUNT",
    "APP_STORE_BUNDLE_ID",
  ])
    expect(env[key]).toBeUndefined();
});
