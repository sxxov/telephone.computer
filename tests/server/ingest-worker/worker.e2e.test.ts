import { MAX_FRAME_EVENTS } from "@common/contracts/limits";
import { createLogger } from "@server/common/platform/logger";
import { expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ControlDb } from "@server/common/control-db/client";
import { holdUploadLock } from "../../support/window-streams";
import {
  localMachines,
  startWorkerApi,
  type WorkerApi,
} from "../../support/worker-api";
import {
  SYNTHETIC_CHAT,
  chatKeyOf,
  connectDevice,
  machineEvents,
  registerDevice,
  requestTicket,
  scratchEntries,
  syntheticEvents,
  windowBegin,
  windowDescriptor,
} from "../../support/worker-device";

const WORKER = fileURLToPath(
  new URL(
    "../../../packages/server/ingest-worker/src/main.ts",
    import.meta.url,
  ),
);
/** What the helpers use of the harness; the whole harness holds handles that are not readonly. */
type Handles = Readonly<{
  control: ControlDb;
  jobs: WorkerApi["jobs"];
  until: WorkerApi["until"];
  session: WorkerApi["session"];
  machinesRoot: string;
  tenantId: string;
  lines: readonly string[];
}>;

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

async function enqueue(
  api: Handles,
  window: r<ReturnType<typeof windowDescriptor>>,
) {
  const result = await api.jobs.enqueue(
    {
      kind: "window",
      idempotencyKey: `window-${window.digest}`,
      priority: 0,
      payload: {
        tenantId: api.tenantId,
        ...window,
        uploadLockGeneration: 1,
      },
    },
    new AbortController().signal,
  );
  if (result.kind !== "enqueued") throw new Error("Window job not enqueued");
  return result.jobId;
}

async function job(api: Handles, jobId: string) {
  return api.control.db
    .selectFrom("jobs")
    .select(["state", "attempt", "error_code"])
    .where("id", "=", jobId)
    .executeTakeFirstOrThrow();
}

/** Waits until the job's machine has booted for it; returns the machine and its loopback port. */
async function bootedMachine(api: Handles, jobId: string, state = "leased") {
  let found: { machineId: string; port: number } | undefined;
  await api.until(async () => {
    const row = await api.control.db
      .selectFrom("worker_machines")
      .select("machine_id")
      .where("job_id", "=", jobId)
      .executeTakeFirst();
    const boot = machineEvents(api.machinesRoot)
      .filter(
        (event) =>
          event.machine_id === row?.machine_id && event.kind === "booted",
      )
      .at(-1);
    if (row === undefined || boot?.port == null) return false;
    found = { machineId: row.machine_id, port: boot.port };
    return (await job(api, jobId)).state === state;
  });
  return found!;
}

/** Waits for the boot to exit by itself and returns its exit code. */
async function exitCode(api: Handles, machineId: string): Promise<number> {
  let code: number | undefined;
  await api.until(async () => {
    code =
      machineEvents(api.machinesRoot)
        .filter(
          (event) => event.machine_id === machineId && event.kind === "stopped",
        )
        .at(-1)?.exit_code ?? undefined;
    return code !== undefined;
  });
  return code!;
}

async function device(api: Handles, jobId: string, port: number) {
  const session = await api.session();
  await registerDevice(session, `phone-${jobId}`);
  // The job was enqueued at lock generation 1: this device's first lock.
  await holdUploadLock(session, chatKeyOf(SYNTHETIC_CHAT));
  const ticket = await requestTicket(session, jobId);
  if (ticket.result.kind !== "issued")
    throw new Error(
      `No stream ticket: ${JSON.stringify(ticket)} ${api.lines.filter((line) => line.includes('"level":"error"')).join("")}`,
    );
  const socket = connectDevice(
    `ws://127.0.0.1:${port}`,
    jobId,
    ticket.result.ticket,
  );
  await socket.opened;
  expect(await socket.next()).toEqual({ kind: "ready" });
  return socket;
}

test("a 1,000-message window streams, validates and completes, then the worker empties scratch and exits 0", async () => {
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
    socket.send(windowBegin(window));
    for (let offset = 0; offset < events.length; offset += MAX_FRAME_EVENTS) {
      const frame = events.slice(offset, offset + MAX_FRAME_EVENTS);
      socket.send({ kind: "events", sourceMessageEvents: frame });
      expect(await socket.next()).toEqual({
        kind: "ack",
        throughSeq: frame.at(-1)!.sequence,
      });
    }
    socket.send({ kind: "window_end" });
    expect(await socket.next()).toEqual({
      kind: "progress",
      step: "validate",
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
