import { APP_VERSION_HEADER } from "@common/contracts/http/app-version";
import { MAX_FRAME_BYTES, MAX_FRAME_EVENTS } from "@common/contracts/limits";
import {
  WorkerFrame,
  type DeviceFrame,
  type SourceMessageEvent,
} from "@common/contracts/ws/job-stream";
import type { ControlDb } from "@server/common/control-db/client";
import { createStreamTicketQueries } from "@server/common/control-db/queries/stream-tickets";
import { assignmentOrder } from "@server/common/jobs/assignment-order";
import { digest } from "@server/common/platform/digest";
import { randomBytes } from "node:crypto";
import { contextAnswer } from "./history-source-context";
import {
  chatEvents,
  type ChatSpec,
  type SyntheticWindow,
} from "./synthetic-history";

// The fake source for ingest load tests (P2-09): one device per tenant that
// holds the tenants' synthetic histories. When a history job's worker says it
// is ready, the device gets a stream ticket as the ticket route issues it,
// opens the job's socket, and streams each window the worker asks for (and
// answers its context calls) until the socket closes: done, yielded or
// killed. A retried job's new worker asks again.

type Window = { chat: r<ChatSpec>; window: r<SyntheticWindow> };
type Counts = {
  connections: number;
  refused: Record<string, number>;
  windows: number;
  frames: number;
  contextCalls: number;
  closes: Record<string, number>;
};
// Synthetic chats whose events a source keeps decoded; workers stream a handful of chats at once.
const CACHED_CHATS = 32;
const TICKET_TTL_MS = 30_000;
const TICKET_PURGE = 100;

export function deviceOf(tenantId: string): string {
  return `device-${tenantId}`;
}

// Bun's WebSocket takes headers; the DOM lib's constructor type does not say so.
const DeviceSocket = globalThis.WebSocket as unknown as new (
  url: string,
  options: Bun.WebSocketOptions,
) => WebSocket;

/** Events frames of at most MAX_FRAME_EVENTS events and half of MAX_FRAME_BYTES each. */
function eventFrames(events: readonly r<SourceMessageEvent>[]): DeviceFrame[] {
  const frames: DeviceFrame[] = [];
  let batch: r<SourceMessageEvent>[] = [];
  let bytes = 0;
  for (const event of events) {
    const size = Buffer.byteLength(JSON.stringify(event));
    if (
      batch.length === MAX_FRAME_EVENTS ||
      (batch.length > 0 && bytes + size > MAX_FRAME_BYTES / 2)
    ) {
      frames.push({ kind: "events", sourceMessageEvents: batch });
      batch = [];
      bytes = 0;
    }
    batch.push(event);
    bytes += size;
  }
  if (batch.length > 0)
    frames.push({ kind: "events", sourceMessageEvents: batch });
  return frames;
}

class Source {
  readonly counts: Counts = {
    connections: 0,
    refused: {},
    windows: 0,
    frames: 0,
    contextCalls: 0,
    closes: {},
  };
  readonly #control: ControlDb;
  readonly #tickets;
  readonly #windows = new Map<string, Window>();
  readonly #cache = new Map<string, readonly r<SourceMessageEvent>[]>();
  readonly #open = new Set<Promise<void>>();

  constructor(
    control: ControlDb,
    chats: readonly r<{
      chat: ChatSpec;
      windows: readonly SyntheticWindow[];
    }>[],
    maxRunningHistoryJobsPerTenant: number,
  ) {
    this.#control = control;
    this.#tickets = createStreamTicketQueries(
      control,
      assignmentOrder(maxRunningHistoryJobsPerTenant),
    );
    for (const item of chats)
      for (const window of item.windows)
        this.#windows.set(window.digest, { chat: item.chat, window });
  }

  #events(chat: r<ChatSpec>): readonly r<SourceMessageEvent>[] {
    const cached = this.#cache.get(chat.chatKey);
    if (cached !== undefined) return cached;
    const events = chatEvents(chat);
    this.#cache.set(chat.chatKey, events);
    if (this.#cache.size > CACHED_CHATS)
      this.#cache.delete(this.#cache.keys().next().value!);
    return events;
  }

  #begin(item: r<Window>): DeviceFrame {
    const { chat, window } = item;
    return {
      kind: "window_begin",
      chatKey: chat.chatKey,
      fromSeq: window.fromSeq,
      throughSeq: window.throughSeq,
      messageCount: window.messageCount,
      digest: window.digest,
      selfSenderIds: [chat.self],
      participants: [...chat.participants],
      contextScope: {
        connectionId: digest("source_connection", chat.tenantId).slice(0, 48),
        generation: digest("source_generation", chat.tenantId).slice(0, 48),
        chat: chat.chat,
      },
    };
  }

  /** Answers one worker frame; returns the chat now streaming, for its context calls. */
  #answer(
    socket: WebSocket,
    frame: r<WorkerFrame>,
    streaming: r<ChatSpec> | undefined,
  ): r<ChatSpec> | undefined {
    const send = (value: r<DeviceFrame>) => {
      socket.send(JSON.stringify(value));
      this.counts.frames += 1;
    };
    if (frame.kind === "context_call" && streaming !== undefined) {
      this.counts.contextCalls += 1;
      send({
        kind: "context_result",
        callId: frame.callId,
        result: contextAnswer(frame.query, this.#events(streaming)),
      });
      return streaming;
    }
    if (frame.kind !== "next_window") return streaming;
    const item = this.#windows.get(frame.digest);
    if (item === undefined || item.window.fromSeq !== frame.fromSeq)
      throw new Error("A worker asked for a window no run planned");
    this.counts.windows += 1;
    send(this.#begin(item));
    const events = this.#events(item.chat).slice(
      item.window.start,
      item.window.end,
    );
    for (const chunk of eventFrames(events)) send(chunk);
    send({ kind: "window_end" });
    return item.chat;
  }

  #stream(url: string, ticket: string): Promise<void> {
    const socket = new DeviceSocket(url, {
      headers: {
        authorization: `Bearer ${ticket}`,
        [APP_VERSION_HEADER]: "1.2.3",
      },
    });
    const closed = Promise.withResolvers<void>();
    let streaming: r<ChatSpec> | undefined;
    socket.onmessage = (event) => {
      try {
        const frame = WorkerFrame.assert(JSON.parse(String(event.data)));
        streaming = this.#answer(socket, frame, streaming);
      } catch (error) {
        closed.reject(error);
        socket.close();
      }
    };
    socket.onclose = (event) => {
      const code = String(event.code);
      this.counts.closes[code] = (this.counts.closes[code] ?? 0) + 1;
      closed.resolve();
    };
    return closed.promise;
  }

  /** The worker of `jobId` listens on `port` and has claimed: get a ticket and stream to it. */
  async connect(jobId: string, port: number): Promise<void> {
    const job = await this.#control.db
      .selectFrom("jobs")
      .select("tenant_id")
      .where("id", "=", jobId)
      .executeTakeFirstOrThrow();
    const tenantId = job.tenant_id!;
    const ticket = randomBytes(32).toString("base64url");
    const issued = await this.#tickets.issue(
      {
        ticket,
        jobId,
        tenantId,
        deviceId: deviceOf(tenantId),
        now: Date.now(),
        ttlMs: TICKET_TTL_MS,
        purgeLimit: TICKET_PURGE,
      },
      AbortSignal.timeout(30_000),
    );
    if (issued.kind !== "issued") {
      this.counts.refused[issued.kind] =
        (this.counts.refused[issued.kind] ?? 0) + 1;
      return;
    }
    this.counts.connections += 1;
    const stream = this.#stream(
      `ws://127.0.0.1:${port}/v2/jobs/${jobId}/stream`,
      ticket,
    );
    this.#open.add(stream);
    try {
      await stream;
    } finally {
      this.#open.delete(stream);
    }
  }
}

/** The fake source over these chats and their planned windows. */
export function startHistorySource(
  control: ControlDb,
  chats: readonly r<{ chat: ChatSpec; windows: readonly SyntheticWindow[] }>[],
  maxRunningHistoryJobsPerTenant: number,
) {
  return new Source(control, chats, maxRunningHistoryJobsPerTenant);
}
export type HistorySource = ReturnType<typeof startHistorySource>;
