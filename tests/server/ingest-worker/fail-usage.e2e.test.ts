import { createLogger } from "@server/common/platform/logger";
import { expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import {
  answerWindow,
  deviceWindows,
  historyStatus,
  openStream,
  startRun,
} from "../../support/history-device";
import { localMachines, startWorkerApi } from "../../support/worker-api";
import {
  SYNTHETIC_CHAT,
  chatKeyOf,
  machineEvents,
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

// The production worker against the real API and a fake model endpoint: a job
// that fails after paid model calls reports them in its `fail` (P2-12).

const WORKER = fileURLToPath(
  new URL(
    "../../../packages/server/ingest-worker/src/main.ts",
    import.meta.url,
  ),
);

function startApi() {
  return startWorkerApi({
    machines: localMachines(WORKER),
    workerLeaseMs: 60_000,
    deviceConnectTimeoutMs: 20_000,
  });
}

/** Every worker a machine booted has exited and been recorded, so teardown races no exit handler. */
function workersExited(api: WorkerHandles) {
  return api.until(async () => {
    const events = machineEvents(api.machinesRoot);
    const stopped = new Set(
      events
        .filter((event) => event.kind === "stopped")
        .map((event) => event.boot_id),
    );
    return events
      .filter((event) => event.kind === "booted")
      .every((event) => stopped.has(event.boot_id));
  });
}

/** The job's ledger rows, one per (attempt, task). */
function ledger(api: WorkerHandles, jobId: string) {
  return api.control.db
    .selectFrom("usage_ledger")
    .select([
      "attempt",
      "task",
      "usage_known",
      "input_tokens",
      "cost_micros",
      "reserved_cost_micros",
    ])
    .where("job_id", "=", jobId)
    .orderBy("task")
    .execute();
}

/** Streams a 20-message window to its own job's worker and returns the job, machine and socket. */
async function streamedJob(api: WorkerHandles, fromSeq: number) {
  const events = syntheticEvents(20, fromSeq);
  const window = windowDescriptor(events, fromSeq);
  const jobId = await enqueueWindowJob(api, window);
  const machine = await bootedMachine(api, jobId);
  const session = await lockedDevice(api, `phone-fail-${fromSeq}`);
  const socket = await connectToJob(api, session, jobId, machine.port);
  await streamWindow(socket, window, events);
  return { jobId, machine, socket };
}

test("a window whose extraction stays unusable fails the job, and every call it paid for is in the ledger", async () => {
  const api = await startApi();
  try {
    api.llm.answer(() => ({ memories: "not a list" }));
    const { jobId, machine } = await streamedJob(api, 1);
    expect(await exitCode(api, machine.machineId)).toBe(1);
    expect(await jobRow(api, jobId)).toMatchObject({
      state: "failed_final",
      attempt: 1,
      error_code: "invalid_output",
    });
    const rows = await ledger(api, jobId);
    // The window's query embedding (8 tokens), and both extraction calls of 100 (the second asked again).
    expect(
      rows.map((row) => [
        row.attempt,
        row.task,
        row.usage_known,
        row.input_tokens,
      ]),
    ).toEqual([
      [1, "embed", 1, 8],
      [1, "extract_window", 1, 200],
    ]);
    expect(
      api.llm.calls.filter((call) => call.task === "extract_window"),
    ).toHaveLength(2);
  } finally {
    await api.cleanup();
  }
}, 60_000);

test("a device that leaves during an extraction call fails the job with that call's reserved cost", async () => {
  const api = await startApi();
  const held = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  try {
    api.llm.answer(async () => {
      held.resolve();
      await release.promise;
      return { memories: [] };
    });
    const { jobId, machine, socket } = await streamedJob(api, 1);
    await held.promise;
    const left = performance.now();
    socket.close();
    expect(await exitCode(api, machine.machineId)).toBe(1);
    expect(await jobRow(api, jobId)).toMatchObject({
      state: "failed_final",
      error_code: "device_disconnected",
    });
    // The call was aborted after it was sent: the provider may bill it, so its reserve is kept.
    const rows = await ledger(api, jobId);
    expect(rows).toMatchObject([
      { attempt: 1, task: "embed", usage_known: 1 },
      { attempt: 1, task: "extract_window", usage_known: 0, cost_micros: 0 },
    ]);
    expect(rows[1]!.reserved_cost_micros).toBeGreaterThan(0);
    // Recorded, not gated: from the device leaving to the worker's exit, the drain included.
    createLogger({ service: "test", strict: true }).info(
      "worker.fail_reported",
      { durationMs: Math.round(performance.now() - left) },
    );
  } finally {
    release.resolve();
    await api.cleanup();
  }
}, 60_000);

test("a history job failing in its second window reports the attempt's running totals, and the run's cost counts them", async () => {
  const api = await startApi();
  try {
    let extractions = 0;
    // The first window extracts nothing; every later call answers unusable output.
    api.llm.answer(() =>
      extractions++ === 0 ? { memories: [] } : { memories: "not a list" },
    );
    const session = await lockedDevice(api, "phone-history-fail");
    const windows = deviceWindows(2, 10);
    const started = await startRun(session, windows, {
      discovered: 20,
      fetched: 20,
    });
    if (started.result.kind !== "created") throw new Error(started.result.kind);
    const jobId = started.result.jobs[0]!.jobId;
    const socket = await openStream(api, session, jobId);
    expect(await answerWindow(socket, windows)).toBe(0);
    expect(await answerWindow(socket, windows)).toBe(1);
    await workersExited(api);
    expect(await jobRow(api, jobId)).toMatchObject({
      attempt: 1,
      error_code: "invalid_output",
    });
    const rows = await ledger(api, jobId);
    // One row per task for the attempt, raised past window 0's commit by window 1's failed calls:
    // window 0's replyability call, two query embeddings of 8 tokens, and three extraction calls
    // of 100 (the fake's usage); window 1 failed before classifying.
    expect(extractions).toBe(3);
    expect(
      rows.map((row) => [
        row.attempt,
        row.task,
        row.usage_known,
        row.input_tokens,
      ]),
    ).toEqual([
      [1, "classify_replyability", 1, 100],
      [1, "embed", 1, 16],
      [1, "extract_window", 1, 300],
    ]);
    const status = await historyStatus(session, chatKeyOf(SYNTHETIC_CHAT));
    expect(status.result).toMatchObject({
      kind: "history",
      runs: [
        {
          windowsCommitted: 1,
          costMicros: rows.reduce(
            (sum, row) => sum + (row.cost_micros ?? 0),
            0,
          ),
          costKnown: true,
        },
      ],
    });
  } finally {
    await api.cleanup();
  }
}, 60_000);
