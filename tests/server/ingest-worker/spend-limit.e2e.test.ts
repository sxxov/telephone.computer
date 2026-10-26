import { LLM_SPEND_LIMIT_RETRY_MS } from "@server/api/limits";
import { expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import { holdUploadLock } from "../../support/window-streams";
import { localMachines, startWorkerApi } from "../../support/worker-api";
import {
  SYNTHETIC_CHAT,
  chatKeyOf,
  requestTicket,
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

// OpenAI's spend limit (C141, C143) through the production worker, the real API and a fake model endpoint that
// refuses for the limit: the job is put back unspent after a short delay and its machine ends normally, the device
// is told when the job runs again. While the fake keeps refusing the job is refused
// again and again and fails nothing; once the fake accepts, the same job completes on its next run.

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

test("a job OpenAI refuses for its spend limit is put back unspent, again and again, and completes on its next run once OpenAI accepts", async () => {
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
      run_after: refusedAt + LLM_SPEND_LIMIT_RETRY_MS,
      error_code: "spend_limited",
    });
    // The refused attempt spent nothing, so the ledger has no row for it.
    expect(
      await api.control.db.selectFrom("usage_ledger").selectAll().execute(),
    ).toEqual([]);

    // The device is told when its job runs again, which costs it no try; the answer is the job row's own.
    expect(await requestTicket(first.session, first.jobId)).toEqual({
      status: 503,
      retryAfter: String(LLM_SPEND_LIMIT_RETRY_MS / 1000),
      result: {
        kind: "llm_budget_reached",
        resetsAt: new Date(refusedAt + LLM_SPEND_LIMIT_RETRY_MS).toISOString(),
      },
    });

    // While OpenAI keeps refusing, the job runs again after each delay and is put back each time, failing nothing.
    for (let attempt = 2; attempt <= 3; attempt++) {
      api.clock.advance(LLM_SPEND_LIMIT_RETRY_MS);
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
        state: "queued",
        attempt,
        max_attempts: attempt + 1,
        error_code: "spend_limited",
      });
    }
    expect(api.llm.refusals).toBeGreaterThanOrEqual(3);

    // The limit is raised: with no step of anyone's, the job's next run completes it.
    api.llm.limit(false);
    api.clock.advance(LLM_SPEND_LIMIT_RETRY_MS);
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
      attempt: 4,
    });
    expect(api.llm.calls.some((call) => call.task === "extract_window")).toBe(
      true,
    );
  } finally {
    await api.cleanup();
  }
}, 120_000);
