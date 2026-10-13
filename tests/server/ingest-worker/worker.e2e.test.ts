import { createLogger } from "@server/common/platform/logger";
import { expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { localMachines, startWorkerApi } from "../../support/worker-api";
import {
  scratchEntries,
  syntheticEvents,
  windowBegin,
  windowDescriptor,
} from "../../support/worker-device";
import {
  bootedMachine,
  device,
  enqueueWindowJob as enqueue,
  exitCode,
  jobRow as job,
  streamWindow,
} from "../../support/worker-job";

const WORKER = fileURLToPath(
  new URL(
    "../../../packages/server/ingest-worker/src/main.ts",
    import.meta.url,
  ),
);
// Heartbeats run every third of this (real time); leases expire only when a test moves the clock.
const LEASE_MS = 900;

function startApi(
  env: Record<string, string> = {},
  deviceConnectTimeoutMs = 20_000,
) {
  return startWorkerApi({
    machines: localMachines(WORKER, env),
    workerLeaseMs: LEASE_MS,
    deviceConnectTimeoutMs,
  });
}

test("a 1,000-message window streams, validates, extracts and commits, then the worker empties scratch and exits 0", async () => {
  const api = await startApi();
  try {
    const events = syntheticEvents(1000);
    const window = windowDescriptor(events);
    const jobId = await enqueue(api, window);
    const machine = await bootedMachine(api, jobId);
    // Stands for a pipeline step's temporary file; the exit must remove it.
    writeFileSync(
      join(
        api.machinesRoot,
        "machines",
        machine.machineId,
        "scratch",
        "step.tmp",
      ),
      "x",
    );
    const started = performance.now();
    const socket = await device(api, jobId, machine.port);
    await streamWindow(socket, window, events);
    // Synthetic chatter yields no memories and no replyable message: the commit holds a receipt and ends the job.
    for (const step of ["validate", "extract", "replyability", "commit"])
      expect(await socket.next()).toEqual({
        kind: "progress",
        step,
        count: 1000,
      });
    expect(await socket.next()).toEqual({
      kind: "done",
      summary: { processedCount: 1000 },
    });
    expect(await socket.closed).toBe(1000);
    const streamMs = performance.now() - started;
    expect(await exitCode(api, machine.machineId)).toBe(0);
    expect(await job(api, jobId)).toEqual({
      state: "succeeded",
      attempt: 1,
      error_code: null,
    });
    expect(scratchEntries(api.machinesRoot, machine.machineId)).toEqual([]);
    createLogger({ service: "test", strict: true }).info(
      "worker.window_streamed",
      {
        count: events.length,
        durationMs: Math.round(streamMs),
      },
    );
  } finally {
    await api.cleanup();
  }
}, 60_000);

test("a stale lease ends the worker with exit code 2 and empty scratch", async () => {
  const api = await startApi();
  try {
    const events = syntheticEvents(10);
    const window = windowDescriptor(events);
    const jobId = await enqueue(api, window);
    const machine = await bootedMachine(api, jobId);
    writeFileSync(
      join(
        api.machinesRoot,
        "machines",
        machine.machineId,
        "scratch",
        "step.tmp",
      ),
      "x",
    );
    const socket = await device(api, jobId, machine.port);
    socket.send(windowBegin(window));
    // The lease lapses; the reaper requeues the job (one attempt: failed_final) and the next heartbeat is lost.
    api.clock.advance(LEASE_MS + 1);
    expect(await socket.next()).toEqual({ kind: "error", code: "lease_lost" });
    expect(await exitCode(api, machine.machineId)).toBe(2);
    expect(scratchEntries(api.machinesRoot, machine.machineId)).toEqual([]);
    expect((await job(api, jobId)).error_code).toBe("lease_expired");
  } finally {
    await api.cleanup();
  }
}, 60_000);

test("a window that fails validation gets an error frame, fails the job and exits 1 with empty scratch", async () => {
  const api = await startApi();
  try {
    const events = syntheticEvents(5);
    const window = windowDescriptor(events);
    const jobId = await enqueue(api, window);
    const machine = await bootedMachine(api, jobId);
    writeFileSync(
      join(
        api.machinesRoot,
        "machines",
        machine.machineId,
        "scratch",
        "step.tmp",
      ),
      "x",
    );
    const socket = await device(api, jobId, machine.port);
    socket.send(windowBegin(window));
    // Same count, different content: the digest no longer matches the descriptor.
    socket.send({
      kind: "events",
      sourceMessageEvents: syntheticEvents(5).map((event) => ({
        ...event,
        eventId: `${event.eventId}-edited`,
      })),
    });
    expect(await socket.next()).toEqual({ kind: "ack", throughSeq: 5 });
    socket.send({ kind: "window_end" });
    expect(await socket.next()).toEqual({
      kind: "error",
      code: "invalid_window",
    });
    expect(await exitCode(api, machine.machineId)).toBe(1);
    expect(await job(api, jobId)).toEqual({
      state: "failed_final",
      attempt: 1,
      error_code: "invalid_window",
    });
    expect(scratchEntries(api.machinesRoot, machine.machineId)).toEqual([]);
  } finally {
    await api.cleanup();
  }
}, 60_000);

test("a device that never connects fails the job as device_absent; the worker exits 1 with empty scratch", async () => {
  const api = await startApi({}, 300);
  try {
    const jobId = await enqueue(api, windowDescriptor(syntheticEvents(3)));
    const machine = await bootedMachine(api, jobId);
    writeFileSync(
      join(
        api.machinesRoot,
        "machines",
        machine.machineId,
        "scratch",
        "step.tmp",
      ),
      "x",
    );
    expect(await exitCode(api, machine.machineId)).toBe(1);
    expect(await job(api, jobId)).toEqual({
      state: "failed_final",
      attempt: 1,
      error_code: "device_absent",
    });
    expect(scratchEntries(api.machinesRoot, machine.machineId)).toEqual([]);
  } finally {
    await api.cleanup();
  }
}, 60_000);

test("a worker whose environment carries control-DB or Fly API variables refuses to start, never claims, and exits 1", async () => {
  for (const leaked of [
    { CONTROL_DB_URL: "file:/control.db" },
    { FLY_API_TOKEN: "FlyV1 synthetic" },
  ]) {
    const api = await startApi(leaked);
    try {
      const jobId = await enqueue(api, windowDescriptor(syntheticEvents(1)));
      const machine = await bootedMachine(api, jobId, "queued");
      expect(await exitCode(api, machine.machineId)).toBe(1);
      expect(await job(api, jobId)).toEqual({
        state: "queued",
        attempt: 0,
        error_code: null,
      });
      expect(scratchEntries(api.machinesRoot, machine.machineId)).toEqual([]);
    } finally {
      await api.cleanup();
    }
  }
}, 60_000);
