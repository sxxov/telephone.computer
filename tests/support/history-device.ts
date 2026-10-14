import {
  ControlHistoryRunResult,
  HistoryStatus,
  StartHistoryRunResult,
} from "@common/contracts/http/history";
import { parseResponse } from "@common/contracts/parse-response";
import type {
  SourceMessageEvent,
  WorkerFrame,
} from "@common/contracts/ws/job-stream";
import type { ControlDb } from "@server/common/control-db/client";
import { type, type Type } from "arktype";
import type { createAuthRequest } from "./auth-harness-process";
import {
  connectDevice,
  machineEvents,
  requestTicket,
  syntheticEvents,
  windowBegin,
  windowDescriptor,
} from "./worker-device";

type Session = ReturnType<typeof createAuthRequest>;
type Socket = ReturnType<typeof connectDevice>;
export type DeviceWindow = {
  descriptor: ReturnType<typeof windowDescriptor>;
  events: readonly SourceMessageEvent[];
};

/** `count` windows of `size` synthetic messages each, from sequence `fromSeq`, as the device holds them. */
export function deviceWindows(
  count: number,
  size: number,
  fromSeq = 1,
): DeviceWindow[] {
  return Array.from({ length: count }, (_, index) => {
    const start = fromSeq + index * size;
    const events = syntheticEvents(size, start);
    return { descriptor: windowDescriptor(events, start), events };
  });
}

async function call<S extends Type<{ kind: string }>>(
  session: Session,
  schema: S,
  path: string,
  body?: r<Record<string, unknown>>,
): Promise<{ status: number; result: S["infer"] }> {
  const response = await session(path, body);
  const result = parseResponse(schema, await response.json());
  if (result instanceof type.errors || result.kind === "unsupported")
    throw new Error(`Invalid answer: ${path}`);
  return { status: response.status, result };
}

/** `POST /v2/chats/{chatKey}/history-runs` with the windows' content-free descriptors. */
export function startRun(
  session: Session,
  windows: readonly r<DeviceWindow>[],
  counts: r<{ discovered: number; fetched: number; committed?: number }>,
) {
  const chatKey = windows[0]!.descriptor.chatKey;
  return call(
    session,
    StartHistoryRunResult,
    `/v2/chats/${chatKey}/history-runs`,
    {
      windows: windows.map(
        ({ descriptor: { chatKey: _chat, ...window } }) => window,
      ),
      ...counts,
    },
  );
}

export function historyStatus(session: Session, chatKey: string) {
  return call(session, HistoryStatus, `/v2/chats/${chatKey}/history`);
}

export function controlRun(
  session: Session,
  runId: string,
  action: "pause" | "resume" | "cancel",
) {
  return call(
    session,
    ControlHistoryRunResult,
    `/v2/history-runs/${runId}/${action}`,
    {},
  );
}

type Handles = Readonly<{
  control: ControlDb;
  machinesRoot: string;
  until: (check: () => Promise<boolean>, timeoutMs?: number) => Promise<void>;
}>;

/** Once the job is leased on a booted machine: that boot's loopback port. */
export async function leasedPort(api: Handles, jobId: string) {
  let port: number | undefined;
  await api.until(async () => {
    const row = await api.control.db
      .selectFrom("jobs")
      .leftJoin("worker_machines", (join) =>
        join
          .onRef("worker_machines.job_id", "=", "jobs.id")
          .on("worker_machines.state", "=", "running"),
      )
      .select(["jobs.state", "worker_machines.machine_id"])
      .where("jobs.id", "=", jobId)
      .executeTakeFirstOrThrow();
    port =
      machineEvents(api.machinesRoot)
        .filter(
          (event) =>
            event.machine_id === row.machine_id && event.kind === "booted",
        )
        .at(-1)?.port ?? undefined;
    return row.state === "leased" && port !== undefined;
  });
  return port!;
}

/** A device stream to the job's worker: ticket, socket and the `ready` frame. */
export async function openStream(
  api: Handles,
  session: Session,
  jobId: string,
) {
  const port = await leasedPort(api, jobId);
  const ticket = await requestTicket(session, jobId);
  if (ticket.result.kind !== "issued")
    throw new Error(`No stream ticket: ${ticket.result.kind}`);
  const socket = connectDevice(
    `ws://127.0.0.1:${port}`,
    jobId,
    ticket.result.ticket,
  );
  await socket.opened;
  const ready = await socket.next();
  if (ready.kind !== "ready")
    throw new Error(`Expected ready, got ${ready.kind}`);
  return socket;
}

/** The worker's next request or ending frame, past acks and step progress. */
export async function nextRequest(
  socket: Readonly<Pick<Socket, "next">>,
): Promise<WorkerFrame> {
  for (;;) {
    const frame = await socket.next();
    if (frame.kind !== "ack" && frame.kind !== "progress") return frame;
  }
}

/** Streams the window the worker asked for (or says it is gone), and returns its index. */
export async function answerWindow(
  socket: Readonly<Pick<Socket, "next" | "send">>,
  windows: readonly r<DeviceWindow>[],
  unavailable: ReadonlySet<number> = new Set(),
) {
  const request = await nextRequest(socket);
  if (request.kind !== "next_window")
    throw new Error(`Expected next_window, got ${request.kind}`);
  const window = windows[request.windowIndex]!;
  if (
    request.digest !== window.descriptor.digest ||
    request.fromSeq !== window.descriptor.fromSeq
  )
    throw new Error("The worker asked for a window the run does not hold");
  if (unavailable.has(request.windowIndex)) {
    socket.send({ kind: "window_unavailable" });
    return request.windowIndex;
  }
  socket.send(windowBegin(window.descriptor));
  socket.send({ kind: "events", sourceMessageEvents: window.events });
  socket.send({ kind: "window_end" });
  return request.windowIndex;
}
