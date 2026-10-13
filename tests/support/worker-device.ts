import { APP_VERSION_HEADER } from "@common/contracts/http/app-version";
import { RegisterDeviceResult } from "@common/contracts/http/devices";
import { IssueStreamTicketResult } from "@common/contracts/http/stream";
import { parseResponse } from "@common/contracts/parse-response";
import { CHAT_KEY_DOMAIN } from "@common/contracts/primitives";
import type { CanonicalChatRef } from "@common/contracts/source";
import {
  WINDOW_DIGEST_DOMAIN,
  WorkerFrame,
  type DeviceFrame,
  type SourceMessageEvent,
} from "@common/contracts/ws/job-stream";
import { digest } from "@server/common/platform/digest";
import { type } from "arktype";
import { Database } from "bun:sqlite";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { createAuthRequest } from "./auth-harness-process";

type Session = ReturnType<typeof createAuthRequest>;
export const SYNTHETIC_CHAT = {
  network: "whatsapp",
  accountId: "synthetic-account",
  conversationId: "synthetic-conversation",
} as const;
export const CONTEXT_SCOPE = {
  connectionId: "a".repeat(48),
  generation: "b".repeat(48),
  chat: SYNTHETIC_CHAT,
} as const;

export function chatKeyOf(chat: r<CanonicalChatRef>): string {
  return digest(CHAT_KEY_DOMAIN, [
    chat.network,
    chat.accountId,
    chat.realmId ?? null,
    chat.conversationId,
  ]);
}

/** Synthetic message events with sequences fromSeq.. and no real content. */
export function syntheticEvents(
  count: number,
  fromSeq = 1,
  chat: r<CanonicalChatRef> = SYNTHETIC_CHAT,
): Extract<SourceMessageEvent, { kind: "message" }>[] {
  return Array.from({ length: count }, (_, index) => ({
    kind: "message" as const,
    sequence: fromSeq + index,
    eventId: `event-${fromSeq + index}`,
    observedAt: null,
    source: { chat, messageId: `message-${fromSeq + index}`, partId: "0" },
    senderId: index % 3 === 0 ? "self" : "peer",
    sourceTimestamp: "2026-10-12T00:00:00Z",
    originalMessageAt: null,
    text: `synthetic text ${fromSeq + index}`,
  }));
}

export function windowDescriptor(
  events: r<readonly SourceMessageEvent[]>,
  fromSeq = 1,
  chat: r<CanonicalChatRef> = SYNTHETIC_CHAT,
) {
  return {
    chatKey: chatKeyOf(chat),
    fromSeq,
    throughSeq: fromSeq + Math.max(events.length, 1) - 1,
    messageCount: events.length,
    digest: digest(WINDOW_DIGEST_DOMAIN, events),
  };
}

export function windowBegin(
  window: r<ReturnType<typeof windowDescriptor>>,
): Extract<DeviceFrame, { kind: "window_begin" }> {
  return {
    kind: "window_begin",
    ...window,
    selfSenderIds: ["self"],
    participants: [
      { senderId: "self", displayName: "Me" },
      { senderId: "peer", displayName: "Peer" },
    ],
    contextScope: CONTEXT_SCOPE,
  };
}

export async function registerDevice(session: Session, installationId: string) {
  const response = await session("/v2/devices", { installationId });
  const result = parseResponse(RegisterDeviceResult, await response.json());
  if (result instanceof type.errors || result.kind !== "registered")
    throw new Error("Expected a registered device");
  return result.deviceId;
}

export async function requestTicket(session: Session, jobId: string) {
  const response = await session(`/v2/jobs/${jobId}/stream-ticket`, {});
  const result = parseResponse(IssueStreamTicketResult, await response.json());
  if (result instanceof type.errors) throw new Error("Invalid ticket answer");
  return {
    status: response.status,
    retryAfter: response.headers.get("retry-after"),
    result,
  };
}

// Bun's WebSocket takes headers; the DOM lib's constructor type does not say so.
const DeviceSocket = globalThis.WebSocket as unknown as new (
  url: string,
  options: Bun.WebSocketOptions,
) => WebSocket;

/**
 * A scripted device socket that queues the worker's frames for the test to
 * read in order. `origin` is the worker's own (`ws://`) or the API's
 * (`wss://`, trusting `ca`); either way only the ticket is sent.
 */
export function connectDevice(
  origin: string,
  jobId: string,
  ticket: string,
  ca?: string,
) {
  const socket = new DeviceSocket(`${origin}/v2/jobs/${jobId}/stream`, {
    headers: {
      authorization: `Bearer ${ticket}`,
      [APP_VERSION_HEADER]: "1.2.3",
    },
    ...(ca === undefined ? {} : { tls: { ca } }),
  });
  const frames: WorkerFrame[] = [];
  const changed = new EventTarget();
  const opened = Promise.withResolvers<void>();
  const closed = Promise.withResolvers<number>();
  socket.onopen = () => opened.resolve();
  socket.onerror = () => opened.reject(new Error("Device socket failed"));
  socket.onclose = (event) => {
    closed.resolve(event.code);
    changed.dispatchEvent(new Event("changed"));
  };
  socket.onmessage = (event) => {
    frames.push(WorkerFrame.assert(JSON.parse(String(event.data))));
    changed.dispatchEvent(new Event("changed"));
  };
  let read = 0;
  let ended = false;
  void closed.promise.then(() => {
    ended = true;
  });
  /** The next frame the worker sent, in order; fails once the socket closed without one. */
  async function next(): Promise<WorkerFrame> {
    const signal = AbortSignal.timeout(20_000);
    while (frames.length <= read) {
      if (ended) throw new Error("Device socket closed before the next frame");
      await new Promise<void>((resolve, reject) => {
        changed.addEventListener("changed", () => resolve(), { once: true });
        signal.addEventListener("abort", () => reject(signal.reason), {
          once: true,
        });
      });
    }
    return frames[read++]!;
  }
  return {
    opened: opened.promise,
    closed: closed.promise,
    frames,
    next,
    send: (frame: r<DeviceFrame> | string) =>
      socket.send(typeof frame === "string" ? frame : JSON.stringify(frame)),
    /** One binary frame: a chunk of the open attachment. */
    sendBytes: (bytes: r<Uint8Array>) =>
      // The socket reads the chunk without writing it.
      socket.send(bytes as wr.unsafe<typeof bytes>),
    close: () => socket.close(),
  };
}

type MachineEvent = {
  machine_id: string;
  kind: string;
  boot_id: string | null;
  pid: number | null;
  port: number | null;
  exit_code: number | null;
};

/** The local machine registry's lifecycle log, read-only. */
export function machineEvents(root: string): MachineEvent[] {
  if (!existsSync(join(root, "registry", "registry.sqlite"))) return [];
  const registry = new Database(join(root, "registry", "registry.sqlite"), {
    readonly: true,
  });
  try {
    return registry
      .query(
        "SELECT machine_id, kind, boot_id, pid, port, exit_code FROM machine_events ORDER BY seq",
      )
      .all() as MachineEvent[];
  } finally {
    registry.close();
  }
}

export function scratchEntries(root: string, machineId: string): string[] {
  const scratch = join(root, "machines", machineId, "scratch");
  return existsSync(scratch) ? readdirSync(scratch) : [];
}
