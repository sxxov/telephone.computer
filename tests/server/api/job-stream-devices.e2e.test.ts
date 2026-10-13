import { MAX_FRAME_EVENTS } from "@common/contracts/limits";
import type { CanonicalChatRef } from "@common/contracts/source";
import type { ControlDb } from "@server/common/control-db/client";
import { createLogger } from "@server/common/platform/logger";
import { expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import {
  enqueueWindow,
  enqueuedJob,
  holdUploadLock,
} from "../../support/window-streams";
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
  until: WorkerApi["until"];
  session: WorkerApi["session"];
  origin: string;
  ca: string;
  lines: readonly string[];
  machinesRoot: string;
}>;
type Phone = Readonly<{
  session: Awaited<ReturnType<WorkerApi["session"]>>;
  deviceId: string;
}>;

// Heartbeats run every third of this (real time); leases expire only when the test moves the clock.
const LEASE_MS = 900;
const UPLOAD_LOCK_TTL_MS = 30_000;

async function phone(api: Handles, name: string): Promise<Phone> {
  const session = await api.session();
  return { session, deviceId: await registerDevice(session, name) };
}

/**
 * Waits until the job's worker has claimed it, so the stream can reach the
 * worker; returns the boot running it.
 */
async function leased(api: Handles, jobId: string) {
  let boot = { machineId: "", bootId: "" };
  await api.until(async () => {
    const row = await api.control.db
      .selectFrom("jobs")
      .innerJoin("worker_machines", "worker_machines.job_id", "jobs.id")
      .select(["jobs.state", "worker_machines.machine_id"])
      .where("jobs.id", "=", jobId)
      .executeTakeFirst();
    if (row?.state !== "leased") return false;
    const booted = machineEvents(api.machinesRoot)
      .filter(
        (event) =>
          event.machine_id === row.machine_id && event.kind === "booted",
      )
      .at(-1);
    boot = { machineId: row.machine_id, bootId: booted?.boot_id ?? "" };
    return true;
  });
  return boot;
}

/** Waits for the boot to exit by itself; returns its exit code. */
async function exited(api: Handles, boot: r<{ bootId: string }>) {
  let code: number | null | undefined;
  await api.until(async () => {
    code = machineEvents(api.machinesRoot).find(
      (event) => event.kind === "stopped" && event.boot_id === boot.bootId,
    )?.exit_code;
    return code !== undefined;
  });
  return code;
}

async function finished(api: Handles, jobId: string) {
  let state = "";
  await api.until(async () => {
    state = (
      await api.control.db
        .selectFrom("jobs")
        .select("state")
        .where("id", "=", jobId)
        .executeTakeFirstOrThrow()
    ).state;
    return state !== "queued" && state !== "leased";
  });
  return state;
}

/** Streams a whole window through the API's public listener, as the app will. */
async function streamWindow(
  api: Handles,
  device: Phone,
  jobId: string,
  events: r<ReturnType<typeof syntheticEvents>>,
  chat: r<CanonicalChatRef>,
) {
  const ticket = await requestTicket(device.session, jobId);
  if (ticket.result.kind !== "issued")
    throw new Error(`No stream ticket: ${JSON.stringify(ticket)}`);
  const socket = connectDevice(
    api.origin.replace("https:", "wss:"),
    jobId,
    ticket.result.ticket,
    api.ca,
  );
  await socket.opened;
  expect(await socket.next()).toEqual({ kind: "ready" });
  socket.send(windowBegin(windowDescriptor(events, events[0]!.sequence, chat)));
  for (let offset = 0; offset < events.length; offset += MAX_FRAME_EVENTS) {
    const frame = events.slice(offset, offset + MAX_FRAME_EVENTS);
    socket.send({ kind: "events", sourceMessageEvents: frame });
    expect(await socket.next()).toEqual({
      kind: "ack",
      throughSeq: frame.at(-1)!.sequence,
    });
  }
  socket.send({ kind: "window_end" });
  // Validation, extraction (the fake model finds nothing to remember), replyability and the commit.
  for (const step of ["validate", "extract", "replyability", "commit"])
    expect(await socket.next()).toMatchObject({ kind: "progress", step });
  expect(await socket.next()).toEqual({
    kind: "done",
    summary: { processedCount: events.length },
  });
  expect(await socket.closed).toBe(1000);
}

/** The devices whose tickets a worker redeemed, in order. */
function streamingDevices(api: Handles): unknown[] {
  return api.lines
    .map((line) => JSON.parse(line) as Record<string, unknown>)
    .filter(
      (line) =>
        line.event === "stream.ticket_redeem" && line.state === "redeemed",
    )
    .map((line) => line.deviceId);
}

test("two devices of one tenant: only the lock holder's stream reaches the worker, then after lock expiry the other device's job does", async () => {
  const api = await startWorkerApi({
    machines: localMachines(WORKER),
    workerLeaseMs: LEASE_MS,
    deviceConnectTimeoutMs: 20_000,
  });
  try {
    const chat = SYNTHETIC_CHAT;
    const first = await phone(api, "two-devices-first");
    const second = await phone(api, "two-devices-second");
    expect(await holdUploadLock(first.session, chatKeyOf(chat))).toBe(1);
    const firstEvents = syntheticEvents(150, 1, chat);
    const firstWindow = windowDescriptor(firstEvents, 1, chat);
    // The other device can neither enqueue the chat's windows nor stream the holder's job.
    expect((await enqueueWindow(second.session, firstWindow)).result).toEqual({
      kind: "upload_lock_required",
    });
    const firstJob = await enqueuedJob(first.session, firstWindow);
    const firstBoot = await leased(api, firstJob);
    expect((await requestTicket(second.session, firstJob)).result).toEqual({
      kind: "upload_lock_required",
    });
    const started = performance.now();
    await streamWindow(api, first, firstJob, firstEvents, chat);
    const routedMs = performance.now() - started;
    expect(await finished(api, firstJob)).toBe("succeeded");
    expect(await exited(api, firstBoot)).toBe(0);
    expect(streamingDevices(api)).toEqual([first.deviceId]);

    // The holder stops renewing; once the lock lapses the other device takes it.
    api.clock.advance(UPLOAD_LOCK_TTL_MS);
    expect(await holdUploadLock(second.session, chatKeyOf(chat))).toBe(2);
    const secondEvents = syntheticEvents(40, 151, chat);
    const secondWindow = windowDescriptor(secondEvents, 151, chat);
    expect((await enqueueWindow(first.session, secondWindow)).result).toEqual({
      kind: "upload_lock_required",
    });
    const secondJob = await enqueuedJob(second.session, secondWindow);
    const secondBoot = await leased(api, secondJob);
    expect((await requestTicket(first.session, secondJob)).result).toEqual({
      kind: "upload_lock_required",
    });
    await streamWindow(api, second, secondJob, secondEvents, chat);
    expect(await finished(api, secondJob)).toBe("succeeded");
    expect(await exited(api, secondBoot)).toBe(0);
    expect(secondBoot.bootId).not.toBe(firstBoot.bootId);
    expect(streamingDevices(api)).toEqual([first.deviceId, second.deviceId]);
    createLogger({ service: "test", strict: true }).info(
      "stream.routed_window",
      { count: firstEvents.length, durationMs: Math.round(routedMs) },
    );
  } finally {
    await api.cleanup();
  }
}, 60_000);
