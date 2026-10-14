import { createCapability } from "@server/common/jobs/capability";
import { EMBED_TASK } from "@server/common/llm/tasks";
import { encodeVector } from "@server/common/memory/vectors";
import { createLogger } from "@server/common/platform/logger";
import { createApiClient } from "@server/ingest-worker/adapters/api-client";
import { CAPABILITY_SECRET } from "./machine-manager-fixture";
import { fakeMachines, startWorkerApi, type WorkerApi } from "./worker-api";
import {
  SYNTHETIC_CHAT,
  syntheticEvents,
  windowDescriptor,
} from "./worker-device";

const LEASE_MS = 60_000;
const silent = createLogger({ service: "test", strict: true, sink: () => {} });

/** What the helpers use of the harness; the whole harness holds handles that are not readonly. */
export type Handles = Readonly<{
  control: WorkerApi["control"];
  jobs: WorkerApi["jobs"];
  until: WorkerApi["until"];
  clock: Readonly<WorkerApi["clock"]>;
  privateUrl: WorkerApi["privateUrl"];
  users: readonly Readonly<{ userId: string }>[];
  groupId: string;
}>;

/** A window job for `tenant`'s user on the conversation `conversation`, assigned to a (fake) machine. */
export async function assignedWindow(
  api: Handles,
  tenant: number,
  conversation: string,
) {
  const chat = { ...SYNTHETIC_CHAT, conversationId: conversation };
  const window = windowDescriptor(syntheticEvents(3, 1, chat), 1, chat);
  const tenantId = api.users[tenant]!.userId;
  const enqueued = await api.jobs.enqueue(
    {
      kind: "window",
      idempotencyKey: `memory-context-${tenant}-${conversation}`,
      priority: 0,
      payload: { tenantId, ...window, uploadLockGeneration: 1 },
    },
    new AbortController().signal,
  );
  if (enqueued.kind !== "enqueued") throw new Error("Job not enqueued");
  return {
    ...(await assigned(api, enqueued.jobId)),
    tenantId,
    chatKey: window.chatKey,
  };
}

export async function assigned(api: Handles, jobId: string) {
  let machineId = "";
  await api.until(async () => {
    const row = await api.control.db
      .selectFrom("worker_machines")
      .select("machine_id")
      .where("job_id", "=", jobId)
      .executeTakeFirst();
    machineId = row?.machine_id ?? "";
    return row !== undefined;
  });
  return { jobId, machineId };
}

export function capability(
  api: Handles,
  job: r<{ jobId: string; machineId: string }>,
  ttlMs = 3_600_000,
) {
  return createCapability(CAPABILITY_SECRET, api.clock).mint({
    jobId: job.jobId,
    machineId: job.machineId,
    expiresAt: api.clock.now() + ttlMs,
  });
}

/** The worker's own API client for `job`, as its machine would hold it. */
export function workerClient(api: Handles, jobId: string, token: string) {
  return createApiClient({
    baseUrl: api.privateUrl(),
    jobId,
    capability: token,
    policy: {
      timeoutMs: 10_000,
      retryAttempts: 1,
      retryBaseMs: 1,
      retryMaxMs: 1,
      migrationWaitMs: 0,
      migrationRetryMs: 1,
    },
    logger: silent,
  });
}

/** A raw call, for answers the worker client turns into errors (401, 400). */
export async function post(
  api: Handles,
  jobId: string,
  token: string,
  body: unknown,
) {
  const response = await fetch(
    `${api.privateUrl()}/internal/v2/jobs/${jobId}/memory-context`,
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
    },
  );
  return { status: response.status, body: (await response.json()) as unknown };
}

export const query = (
  vector: r<Float32Array>,
  model: string = EMBED_TASK.model,
) => ({
  model,
  dims: vector.length,
  values: encodeVector(vector),
});

export function startApi() {
  return startWorkerApi({
    machines: fakeMachines,
    workerLeaseMs: LEASE_MS,
    deviceConnectTimeoutMs: 60_000,
  });
}
