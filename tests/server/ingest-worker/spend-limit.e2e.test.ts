import { LlmBudgetReached } from "@common/contracts/http/errors";
import { parseResponse } from "@common/contracts/parse-response";
import { LLM_LIMIT_CACHE_MS, LLM_LIMIT_PROBE_MS } from "@server/api/limits";
import { readSpendLimit } from "@server/common/control-db/queries/llm-spend-limit";
import { type } from "arktype";
import { expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import { holdUploadLock } from "../../support/window-streams";
import { localMachines, startWorkerApi } from "../../support/worker-api";
import {
  SYNTHETIC_CHAT,
  chatKeyOf,
  syntheticEvents,
  windowDescriptor,
} from "../../support/worker-device";
import {
  bootedMachine,
  connectToJob,
  enqueueWindowJob,
  exitCode,
  jobRow,
  lockedDevice,
  streamWindow,
  type WorkerHandles,
} from "../../support/worker-job";

// OpenAI's spend limit (C141) through the production worker, the real API and a fake model endpoint that refuses
// for the limit: the job is put back unspent and its machine ends normally, new paid work is refused and no
// machine is given out while the limit holds; once the limit lifts the same job runs again and completes.

const WORKER = fileURLToPath(
  new URL(
    "../../../packages/server/ingest-worker/src/main.ts",
    import.meta.url,
  ),
);
const CHAT = chatKeyOf(SYNTHETIC_CHAT);

function startApi() {
  return startWorkerApi({
    machines: localMachines(WORKER),
    workerLeaseMs: 60_000,
    deviceConnectTimeoutMs: 20_000,
  });
}

/** The device sends a window's descriptor as the sync service does, and the API answers with its job. */
async function sendWindow(
  session: Awaited<ReturnType<WorkerHandles["session"]>>,
  window: r<ReturnType<typeof windowDescriptor>>,
) {
  const { chatKey, ...descriptor } = window;
  const response = await session(`/v2/chats/${chatKey}/windows`, descriptor);
  return { status: response.status, body: (await response.json()) as unknown };
}

/** A device that sends a 20-message window through the API and streams it to the worker of its job. */
async function streamedJob(api: WorkerHandles, fromSeq: number) {
  const events = syntheticEvents(20, fromSeq);
  const window = windowDescriptor(events, fromSeq);
  const session = await lockedDevice(api, `phone-limit-${fromSeq}`);
  const sent = await sendWindow(session, window);
  const { kind, jobId } = sent.body as { kind: string; jobId: string };
  expect(kind).toBe("enqueued");
  const machine = await bootedMachine(api, jobId);
  const socket = await connectToJob(api, session, jobId, machine.port);
  await streamWindow(socket, window, events);
  return { jobId, machine, session, window, events };
}

function jobState(api: WorkerHandles, jobId: string) {
  return api.control.db
    .selectFrom("jobs")
    .select(["state", "attempt", "max_attempts", "run_after", "error_code"])
    .where("id", "=", jobId)
    .executeTakeFirstOrThrow();
}

test("a job OpenAI refuses for its spend limit is held unspent, new paid work is refused, and the job completes once the limit lifts", async () => {
  const api = await startApi();
  try {
    api.llm.limit(true);
    const first = await streamedJob(api, 1);
    // The worker reported the refusal and ended normally: not failed, and not a failure of the job.
    expect(await exitCode(api, first.machine.machineId)).toBe(0);
    const refusedAt = api.clock.now();
    expect(api.llm.refusals).toBeGreaterThanOrEqual(1);
    expect(await jobState(api, first.jobId)).toEqual({
      state: "queued",
      attempt: 1,
      // The runtime allows one attempt per job here; the refusal gave one back.
      max_attempts: 2,
      run_after: refusedAt + LLM_LIMIT_PROBE_MS,
      error_code: null,
    });
    expect(await readSpendLimit(api.control)).toBe(refusedAt);

    // Replicas notice within the cache interval: new paid work gets the reason and when to ask again.
    api.clock.advance(LLM_LIMIT_CACHE_MS);
    const next = windowDescriptor(syntheticEvents(3, 100), 100);
    const { chatKey, ...descriptor } = next;
    const refused = await first.session(
      `/v2/chats/${chatKey}/windows`,
      descriptor,
    );
    expect(refused.status).toBe(503);
    expect(refused.headers.get("retry-after")).toBe(
      String(LLM_LIMIT_PROBE_MS / 1000 - LLM_LIMIT_CACHE_MS / 1000),
    );
    const body = parseResponse(LlmBudgetReached, await refused.json());
    if (body instanceof type.errors || body.kind === "unsupported")
      throw new Error("Not a budget refusal");
    expect(body.resetsAt).toBe(
      new Date(refusedAt + LLM_LIMIT_PROBE_MS).toISOString(),
    );

    // A job queued while the limit holds gets no machine.
    const waiting = await enqueueWindowJob(
      api,
      windowDescriptor(syntheticEvents(20, 200), 200),
    );
    await api.until(() =>
      Promise.resolve(
        api.lines.some((line) => line.includes('"machine.assignment_held"')),
      ),
    );
    expect(
      await api.control.db
        .selectFrom("worker_machines")
        .select("machine_id")
        .where("job_id", "=", waiting)
        .execute(),
    ).toEqual([]);
    expect((await jobRow(api, waiting)).state).toBe("queued");
    // That job has no device behind it; it is withdrawn so that it does not hold the one probe machine below.
    await api.control.run(
      api.control.db
        .updateTable("jobs")
        .set({ state: "cancelled" })
        .where("id", "=", waiting),
    );

    // The limit is raised and the hold ends: the manager gives the waiting jobs machines, one at a time, and the
    // first job runs again as the same job on a second attempt.
    api.llm.limit(false);
    api.clock.advance(LLM_LIMIT_PROBE_MS);
    // The device asks again as its lock lapsed: it takes the lock anew and sends the window's descriptor again,
    // which hands the same job the new lock; accepted work is neither dropped nor duplicated.
    await holdUploadLock(first.session, CHAT);
    expect(await sendWindow(first.session, first.window)).toEqual({
      status: 200,
      body: { kind: "existing", jobId: first.jobId },
    });
    const machine = await bootedMachine(api, first.jobId);
    const socket = await connectToJob(
      api,
      first.session,
      first.jobId,
      machine.port,
    );
    await streamWindow(socket, first.window, first.events);
    expect(await exitCode(api, machine.machineId)).toBe(0);
    expect(await jobState(api, first.jobId)).toMatchObject({
      state: "succeeded",
      attempt: 2,
    });
    expect(api.llm.calls.some((call) => call.task === "extract_window")).toBe(
      true,
    );
  } finally {
    await api.cleanup();
  }
}, 90_000);
