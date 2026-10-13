import { MAX_FRAME_BYTES, MAX_FRAME_EVENTS } from "@common/contracts/limits";
import type { SourceMessageEvent } from "@common/contracts/ws/job-stream";
import type { ControlDb } from "@server/common/control-db/client";
import { expect } from "bun:test";
import { createHash } from "node:crypto";
import { holdUploadLock } from "./window-streams";
import type { WorkerApi } from "./worker-api";
import {
  SYNTHETIC_CHAT,
  chatKeyOf,
  connectDevice,
  machineEvents,
  registerDevice,
  requestTicket,
  windowBegin,
  windowDescriptor,
} from "./worker-device";

// A scripted device and the job it streams to, against `startWorkerApi` with local machines.

/** What the helpers use of the harness; the whole harness holds handles that are not readonly. */
export type WorkerHandles = Readonly<{
  control: ControlDb;
  jobs: WorkerApi["jobs"];
  until: WorkerApi["until"];
  session: WorkerApi["session"];
  machinesRoot: string;
  tenantId: string;
  lines: readonly string[];
}>;
type Session = Awaited<ReturnType<WorkerApi["session"]>>;
type Window = ReturnType<typeof windowDescriptor>;

/** Enqueues a window job as the API's window route would, at upload-lock generation 1. */
export async function enqueueWindowJob(
  api: WorkerHandles,
  window: r<Window>,
): Promise<string> {
  const result = await api.jobs.enqueue(
    {
      kind: "window",
      idempotencyKey: `window-${window.digest}`,
      priority: 0,
      payload: { tenantId: api.tenantId, ...window, uploadLockGeneration: 1 },
    },
    new AbortController().signal,
  );
  if (result.kind !== "enqueued") throw new Error("Window job not enqueued");
  return result.jobId;
}

export async function jobRow(api: WorkerHandles, jobId: string) {
  return api.control.db
    .selectFrom("jobs")
    .select(["state", "attempt", "error_code"])
    .where("id", "=", jobId)
    .executeTakeFirstOrThrow();
}

/** Waits until the job's machine has booted for it; returns the machine and its loopback port. */
export async function bootedMachine(
  api: WorkerHandles,
  jobId: string,
  state = "leased",
) {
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
    return (await jobRow(api, jobId)).state === state;
  });
  return found!;
}

/**
 * Waits for the machine's latest boot to exit by itself and returns its exit
 * code. A machine reused for a later job has an earlier boot's exit too.
 */
export async function exitCode(
  api: WorkerHandles,
  machineId: string,
): Promise<number> {
  let code: number | undefined;
  await api.until(async () => {
    const events = machineEvents(api.machinesRoot).filter(
      (event) => event.machine_id === machineId,
    );
    const boot = events.filter((event) => event.kind === "booted").at(-1);
    code =
      events.find(
        (event) =>
          event.kind === "stopped" &&
          boot !== undefined &&
          event.boot_id === boot.boot_id,
      )?.exit_code ?? undefined;
    return code !== undefined;
  });
  return code!;
}

/** A signed-in device that holds the synthetic chat's upload lock (generation 1). */
export async function lockedDevice(
  api: WorkerHandles,
  installationId: string,
): Promise<Session> {
  const session = await api.session();
  await registerDevice(session, installationId);
  await holdUploadLock(session, chatKeyOf(SYNTHETIC_CHAT));
  return session;
}

/** Connects the device to the job's worker with a fresh stream ticket, after `ready`. */
export async function connectToJob(
  api: WorkerHandles,
  session: Session,
  jobId: string,
  port: number,
) {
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

/** A new device for one job: registered, holding the lock, connected. */
export async function device(api: WorkerHandles, jobId: string, port: number) {
  return connectToJob(
    api,
    await lockedDevice(api, `phone-${jobId}`),
    jobId,
    port,
  );
}

/** Streams the whole window: begin, every events frame (each acknowledged), end. */
export async function streamWindow(
  socket: r<Awaited<ReturnType<typeof connectToJob>>>,
  window: r<Window>,
  events: readonly r<SourceMessageEvent>[],
): Promise<void> {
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
}

/**
 * Streams one attachment after the window's events: begin with its size and
 * digest, its bytes in binary chunks of at most MAX_FRAME_BYTES, then end.
 * A device told `attachment_skipped` would stop early; this one sends it all.
 */
export function streamAttachment(
  socket: r<Awaited<ReturnType<typeof connectToJob>>>,
  attachment: r<{ eventId: string; mime: string; bytes: Uint8Array }>,
): void {
  const { bytes } = attachment;
  socket.send({
    kind: "attachment_begin",
    eventId: attachment.eventId,
    mime: attachment.mime,
    bytes: bytes.byteLength,
    // Hashing only reads the bytes.
    digest: createHash("sha256")
      .update(bytes as wr.unsafe<typeof bytes>)
      .digest("hex"),
  });
  for (let offset = 0; offset < bytes.byteLength; offset += MAX_FRAME_BYTES)
    socket.sendBytes(bytes.subarray(offset, offset + MAX_FRAME_BYTES));
  socket.send({ kind: "attachment_end" });
}
