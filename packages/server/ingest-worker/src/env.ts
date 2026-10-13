import { OPENAI_API_URL } from "@server/common/llm/openai";
import { loadEnv } from "@server/common/platform/env";
import { AppError } from "@server/common/platform/errors";
import { type } from "arktype";
import { isAbsolute } from "node:path";

const Port = type("string.numeric.parse").narrow(
  (value: number) => Number.isInteger(value) && value > 0 && value <= 65535,
);
const SingleLine = type("string > 0").narrow((value) => !/[\r\n]/.test(value));
const PrivateOrigin = type("string.url").narrow((value) => {
  const url = new URL(value);
  return (
    (url.protocol === "http:" || url.protocol === "https:") &&
    url.username === "" &&
    url.password === ""
  );
});

/** A model endpoint: a directory URL, so the gateway resolves `responses` and `embeddings` under it. */
const LlmBaseUrl = type("string.url").narrow((value) => {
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

/**
 * The worker's whole configuration: its job, its capability, where to reach
 * the API, and the model endpoint and key it extracts with. The model key, a
 * restricted OpenAI project key, is the one credential besides the
 * capability, because only the worker holds the content the model reads
 * (owner decision A, target §1).
 */
const Env = type({
  JOB_ID: SingleLine.atMostLength(128),
  JOB_CAPABILITY: SingleLine.atMostLength(256),
  API_PRIVATE_URL: PrivateOrigin,
  // Fly routes to the machine's own address; local machines share a host and bind loopback.
  HOST: type("string > 0").default("0.0.0.0"),
  PORT: Port,
  SCRATCH_DIR: SingleLine.narrow((value) => isAbsolute(value)),
  LLM_BASE_URL: LlmBaseUrl.default(OPENAI_API_URL),
  LLM_API_KEY: SingleLine.atMostLength(1024),
});
export type WorkerEnv = typeof Env.infer;

// Fly sets these on every machine (docs.fly.io/machines/runtime-environment); they name the
// machine, not a credential. Every other FLY_* key would have come from the API's environment.
const FLY_RUNTIME = new Set([
  "FLY_APP_NAME",
  "FLY_MACHINE_ID",
  "FLY_ALLOC_ID",
  "FLY_REGION",
  "FLY_PUBLIC_IP",
  "FLY_IMAGE_REF",
  "FLY_MACHINE_VERSION",
  "FLY_PRIVATE_IP",
  "FLY_PROCESS_GROUP",
  "FLY_VM_MEMORY_MB",
]);

/**
 * Loads the worker's environment and refuses one that carries the API's
 * secrets: the worker holds no credential except its job capability and
 * its model key.
 */
export function loadWorkerEnv(
  source: r<Record<string, string | undefined>>,
): WorkerEnv {
  const forbidden = Object.keys(source).some(
    (key) =>
      key.startsWith("CONTROL_DB_") ||
      // The API's own model key; a worker gets only LLM_API_KEY.
      key === "OPENAI_API_KEY" ||
      (key.startsWith("FLY_") && !FLY_RUNTIME.has(key)),
  );
  if (forbidden) throw new AppError("env_forbidden", {});
  return loadEnv(Env, source);
}
