import type { ManifestRow } from "./types";

// The keys of `packages/server/ingest-worker/src/env.ts`. The worker app has no Fly secrets and no standing
// machines: the API's machine manager sets these on the worker machine it assigns, from its own configuration,
// and the worker refuses to start if it also holds an API credential (`loadWorkerEnv`).

export const WORKER_SECRETS: readonly ManifestRow[] = [
  {
    key: "JOB_ID",
    where: "machine-manager",
    secret: false,
    source: "derived",
    purpose: "The one job this machine runs.",
  },
  {
    key: "JOB_CAPABILITY",
    where: "machine-manager",
    secret: true,
    source: "derived",
    purpose:
      "The capability the API mints for this job and machine from `JOB_CAPABILITY_SECRET`.",
  },
  {
    key: "API_PRIVATE_URL",
    where: "machine-manager",
    secret: false,
    source: "derived",
    purpose:
      "The API's private origin the worker calls: the API's own `API_PRIVATE_URL`.",
  },
  {
    key: "HOST",
    where: "default",
    secret: false,
    source: "derived",
    purpose:
      "Device stream listener host; the default binds every interface, which Fly routes to.",
  },
  {
    key: "PORT",
    where: "machine-manager",
    secret: false,
    source: "derived",
    purpose:
      "The job port, `MACHINE_POOL_POLICY.jobPort`, behind the http service the Fly proxy replays to.",
  },
  {
    key: "SCRATCH_DIR",
    where: "image",
    secret: false,
    source: "derived",
    purpose:
      "Scratch directory the worker empties on every exit; `/scratch` in the image.",
  },
  {
    key: "LLM_BASE_URL",
    where: "machine-manager",
    secret: false,
    source: "derived",
    purpose: "Model endpoint: the API's `WORKER_LLM_BASE_URL`.",
  },
  {
    key: "LLM_API_KEY",
    where: "machine-manager",
    secret: true,
    source: "derived",
    purpose: "The restricted model key: the API's `WORKER_LLM_API_KEY` (C118).",
  },
];
