import { expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import {
  answerWindow,
  controlRun,
  deviceWindows,
  historyStatus,
  nextRequest,
  openStream,
  startRun,
} from "../../support/history-device";
import {
  enqueueWindow,
  enqueuedJob,
  holdUploadLock,
} from "../../support/window-streams";
import {
  fakeMachines,
  localMachines,
  startWorkerApi,
  type WorkerApi,
} from "../../support/worker-api";
import {
  SYNTHETIC_CHAT,
  chatKeyOf,
  machineEvents,
  registerDevice,
  windowBegin,
} from "../../support/worker-device";

const WORKER = fileURLToPath(
  new URL("../../support/commit-worker.ts", import.meta.url),
);
// Heartbeats run every third of this (real time); leases expire only when a test moves the clock.
const LEASE_MS = 900;
const CHAT = chatKeyOf(SYNTHETIC_CHAT);

type Api = Readonly<{
  control: WorkerApi["control"];
  until: WorkerApi["until"];
  lines: readonly string[];
  machinesRoot: string;
}>;

function startApi() {
  return startWorkerApi({
    machines: localMachines(WORKER, { COMMIT_WINDOW: "device" }),
    workerLeaseMs: LEASE_MS,
    deviceConnectTimeoutMs: 20_000,
  });
}

async function device(api: Readonly<Pick<WorkerApi, "session">>) {
  const session = await api.session();
  await registerDevice(session, "history-phone");
  await holdUploadLock(session, CHAT);
  return session;
}

/** Waits until a heartbeat of the job answered `yield` after the first `from` log lines. */
function yieldAsked(api: Api, jobId: string, from: number) {
  return api.until(async () =>
    api.lines.slice(from).some((line) => {
      const entry = JSON.parse(line) as Record<string, unknown>;
      return (
        entry.event === "job.heartbeat" &&
        entry.jobId === jobId &&
        entry.state === "yield"
      );
    }),
  );
}

function alive(pid: number | null): boolean {
  if (pid === null) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ESRCH")
      return false;
    throw error;
  }
}

/**
 * Every worker process a machine booted is gone and recorded stopped, and
 * the API's event loop turned a few more times, so no exit handler writes
 * the machine registry after teardown removes it.
 */
async function workersExited(api: Api) {
  await api.until(async () => {
    const events = machineEvents(api.machinesRoot);
    const stopped = new Set(
      events
        .filter((event) => event.kind === "stopped")
        .map((event) => event.boot_id),
    );
    return events
      .filter((event) => event.kind === "booted")
      .every((event) => stopped.has(event.boot_id) && !alive(event.pid));
  });
  const seen = api.lines.length;
  await api.until(async () => api.lines.length > seen + 3);
}

async function job(api: Api, jobId: string) {
  return api.control.db
    .selectFrom("jobs")
    .leftJoin("worker_machines", (join) =>
      join
        .onRef("worker_machines.job_id", "=", "jobs.id")
        .on("worker_machines.state", "in", ["assigned", "running"]),
    )
    .select(["jobs.state", "jobs.progress", "worker_machines.machine_id"])
    .where("jobs.id", "=", jobId)
    .executeTakeFirstOrThrow();
}

test("a device streams a run window by window; a live window enqueued mid-import runs before the import resumes from its checkpoint", async () => {
  const api = await startApi();
  try {
    const session = await device(api);
    const windows = deviceWindows(6, 5);
    const started = await startRun(session, windows, {
      discovered: 40,
      fetched: 30,
    });
    expect(started.status).toBe(201);
    if (started.result.kind !== "created") throw new Error(started.result.kind);
    const { runId } = started.result;
    expect(
      started.result.jobs.map((item) => [item.fromWindow, item.throughWindow]),
    ).toEqual([[0, 5]]);
    const historyJob = started.result.jobs[0]!.jobId;
    // Posting the same plan again finds the same run.
    expect(
      (await startRun(session, windows, { discovered: 40, fetched: 30 }))
        .result,
    ).toEqual({
      ...started.result,
      kind: "existing",
    });

    const first = await openStream(api, session, historyJob);
    expect(await answerWindow(first, windows)).toBe(0);
    // The device no longer holds window 1: the worker records it and goes on.
    expect(await answerWindow(first, windows, new Set([1]))).toBe(1);
    expect(await answerWindow(first, windows)).toBe(2);
    const live = deviceWindows(1, 5, 1_000)[0]!;
    const asked = api.lines.length;
    const liveJob = await enqueuedJob(session, live.descriptor);
    await yieldAsked(api, historyJob, asked);
    // The current window still finishes; then the job checkpoints and is requeued.
    expect(await answerWindow(first, windows)).toBe(3);
    expect(await first.closed).toBe(1013);
    expect(first.frames.some((frame) => frame.kind === "done")).toBe(false);

    // The live window gets a machine while the import waits for it.
    await api.until(async () => (await job(api, liveJob)).machine_id !== null);
    const waiting = await job(api, historyJob);
    expect(waiting.state).toBe("queued");
    expect(waiting.machine_id).toBeNull();
    expect(JSON.parse(waiting.progress)).toEqual({
      windowsTotal: 6,
      windowsCommitted: 3,
      messagesProcessed: 15,
      lastWindowRef: "3",
    });
    const midway = await historyStatus(session, CHAT);
    expect(midway.result).toMatchObject({
      kind: "history",
      runs: [
        {
          runId,
          state: "active",
          windowsCommitted: 3,
          coverage: {
            discovered: 40,
            fetched: 30,
            processed: 15,
            failed: 0,
            unavailable: 5,
          },
          nextJob: { jobId: historyJob, queuePosition: 1 },
        },
      ],
    });
    const liveStream = await openStream(api, session, liveJob);
    liveStream.send(windowBegin(live.descriptor));
    liveStream.send({ kind: "events", sourceMessageEvents: live.events });
    liveStream.send({ kind: "window_end" });
    expect(await nextRequest(liveStream)).toEqual({
      kind: "done",
      summary: { processedCount: 5 },
    });

    // Then the import resumes after its checkpoint, on a fresh machine.
    const second = await openStream(api, session, historyJob);
    expect(await answerWindow(second, windows)).toBe(4);
    expect(await answerWindow(second, windows)).toBe(5);
    expect(await nextRequest(second)).toEqual({
      kind: "done",
      summary: { processedCount: 25 },
    });
    expect(await second.closed).toBe(1000);
    await api.until(
      async () => (await job(api, historyJob)).state === "succeeded",
    );
    await workersExited(api);
    // Each lease's running totals, per task: extraction at three micros a window, plus embedding.
    const ledger = await api.control.db
      .selectFrom("usage_ledger")
      .select(["attempt", "task", "cost_micros"])
      .where("job_id", "=", historyJob)
      .orderBy("attempt")
      .orderBy("task")
      .execute();
    expect(
      ledger
        .filter((row) => row.task === "extract_window")
        .map((row) => [row.attempt, row.cost_micros]),
    ).toEqual([
      [1, 9],
      [2, 6],
    ]);
    const spent = ledger.reduce((sum, row) => sum + (row.cost_micros ?? 0), 0);
    expect((await historyStatus(session, CHAT)).result).toEqual({
      kind: "history",
      runs: [
        {
          runId,
          state: "done",
          windowsTotal: 6,
          windowsCommitted: 5,
          coverage: {
            discovered: 40,
            fetched: 30,
            processed: 25,
            failed: 0,
            unavailable: 5,
          },
          costMicros: spent,
          costKnown: true,
          nextJob: null,
        },
      ],
    });
  } finally {
    await api.cleanup();
  }
}, 90_000);

test("pause stops a run after its current window and resume continues it; cancel ends it and its queued jobs", async () => {
  const api = await startApi();
  try {
    const session = await device(api);
    // 66 one-message windows: two jobs, of 64 and 2 windows.
    const windows = deviceWindows(66, 1);
    const started = await startRun(session, windows, {
      discovered: 66,
      fetched: 66,
    });
    if (started.result.kind !== "created") throw new Error(started.result.kind);
    const { runId, jobs } = started.result;
    expect(jobs.map((item) => [item.fromWindow, item.throughWindow])).toEqual([
      [0, 63],
      [64, 65],
    ]);
    const [firstJob, secondJob] = [jobs[0]!.jobId, jobs[1]!.jobId];
    expect((await controlRun(session, "0".repeat(36), "pause")).status).toBe(
      404,
    );

    const first = await openStream(api, session, firstJob);
    expect(await answerWindow(first, windows)).toBe(0);
    const pausedAt = api.lines.length;
    expect(await controlRun(session, runId, "pause")).toEqual({
      status: 200,
      result: { kind: "updated", state: "paused" },
    });
    await yieldAsked(api, firstJob, pausedAt);
    expect(await answerWindow(first, windows)).toBe(1);
    expect(await first.closed).toBe(1013);
    // A paused run gets no machine, however many passes the manager makes.
    const seen = api.lines.length;
    await api.until(async () => api.lines.length > seen + 50);
    expect(await job(api, firstJob)).toMatchObject({
      state: "queued",
      machine_id: null,
    });
    expect((await historyStatus(session, CHAT)).result).toMatchObject({
      runs: [{ runId, state: "paused", windowsCommitted: 2 }],
    });

    expect((await controlRun(session, runId, "resume")).result).toEqual({
      kind: "updated",
      state: "active",
    });
    const resumed = await openStream(api, session, firstJob);
    expect(await answerWindow(resumed, windows)).toBe(2);
    const cancelledAt = api.lines.length;
    expect((await controlRun(session, runId, "cancel")).result).toEqual({
      kind: "updated",
      state: "cancelled",
    });
    await yieldAsked(api, firstJob, cancelledAt);
    expect(await answerWindow(resumed, windows)).toBe(3);
    expect(await resumed.closed).toBe(1013);
    await api.until(
      async () => (await job(api, firstJob)).state === "cancelled",
    );
    await workersExited(api);
    expect((await job(api, secondJob)).state).toBe("cancelled");
    expect((await controlRun(session, runId, "resume")).result).toEqual({
      kind: "run_ended",
      state: "cancelled",
    });
    expect((await historyStatus(session, CHAT)).result).toMatchObject({
      runs: [
        {
          runId,
          state: "cancelled",
          windowsCommitted: 4,
          coverage: { processed: 4, failed: 0, unavailable: 0 },
          nextJob: null,
        },
      ],
    });
  } finally {
    await api.cleanup();
  }
}, 90_000);

test("history starts leave a fifth of the queue to live work, so a live window is admitted however much history waits", async () => {
  // Machines that never run a worker: every job stays queued.
  const api = await startWorkerApi({
    machines: () => fakeMachines(),
    workerLeaseMs: LEASE_MS,
    deviceConnectTimeoutMs: 20_000,
    maxQueuedJobs: 10,
  });
  try {
    const session = await device(api);
    const starts: string[] = [];
    for (let run = 0; run < 9; run++) {
      const { result } = await startRun(
        session,
        deviceWindows(2, 5, 1 + run * 100),
        { discovered: 10, fetched: 10 },
      );
      starts.push(result.kind);
    }
    expect(starts).toEqual([
      ...Array<string>(8).fill("created"),
      "capacity_exhausted",
    ]);
    const live = await enqueueWindow(
      session,
      deviceWindows(1, 3, 5_000)[0]!.descriptor,
    );
    expect(live.result.kind).toBe("enqueued");
  } finally {
    await api.cleanup();
  }
});

test("a run counts the messages another device already uploaded as processed from its start", async () => {
  const api = await startWorkerApi({
    machines: () => fakeMachines(),
    workerLeaseMs: LEASE_MS,
    deviceConnectTimeoutMs: 20_000,
  });
  try {
    const session = await device(api);
    const windows = deviceWindows(2, 5, 1);
    // More messages already uploaded than fetched is not a run of this history.
    const refused = await session(`/v2/chats/${CHAT}/history-runs`, {
      windows: windows.map(
        ({ descriptor: { chatKey: _chat, ...window } }) => window,
      ),
      discovered: 40,
      fetched: 30,
      committed: 31,
    });
    expect(refused.status).toBe(400);
    expect(await refused.json()).toEqual({ kind: "invalid_request" });
    const { result } = await startRun(session, windows, {
      discovered: 40,
      fetched: 30,
      committed: 20,
    });
    expect(result.kind).toBe("created");
    const { result: status } = await historyStatus(session, CHAT);
    expect(status).toMatchObject({
      kind: "history",
      runs: [
        {
          windowsTotal: 2,
          windowsCommitted: 0,
          coverage: {
            discovered: 40,
            fetched: 30,
            processed: 20,
            failed: 0,
            unavailable: 0,
          },
        },
      ],
    });
  } finally {
    await api.cleanup();
  }
});
