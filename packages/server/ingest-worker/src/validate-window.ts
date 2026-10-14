import type { WindowDescriptor } from "@common/contracts/http/internal/jobs";
import { MAX_FRAME_BYTES } from "@common/contracts/limits";
import { CHAT_KEY_DOMAIN } from "@common/contracts/primitives";
import {
  sourceParentKey,
  sourcePartKey,
  type CanonicalChatRef,
} from "@common/contracts/source";
import {
  DeviceFrame,
  WINDOW_DIGEST_DOMAIN,
  type AttachmentBegin,
  type SourceMessageEvent,
  type WindowBegin,
} from "@common/contracts/ws/job-stream";
import { canonicalJson, digest } from "@server/common/platform/digest";
import { ArkErrors } from "arktype";
import { createHash, type Hash } from "node:crypto";
import {
  createAttachmentIntake,
  type AttachmentPolicy,
  type StoredAttachment,
} from "./attachments";

export type Rejection = {
  kind: "rejected";
  code: "invalid_frame" | "invalid_window" | "window_too_large";
};
export type AdmittedWindow = {
  readonly begin: r<WindowBegin>;
  readonly events: readonly r<SourceMessageEvent>[];
  /** Events and kept attachments together; both count toward the window's buffer. */
  readonly bytes: number;
  /** Kept attachments by their message event's id; absent when none was kept. */
  readonly attachments?: ReadonlyMap<string, StoredAttachment>;
};
type Decoded = { kind: "frame"; frame: DeviceFrame; bytes: number };
/**
 * The window a job expects: the descriptor it was enqueued with, or (a
 * `suggest` job) any window of its chat the device declares, of at most
 * `maxMessages` events; its digest is still checked against what arrives.
 */
export type WindowExpectation =
  WindowDescriptor | { chatKey: string; maxMessages: number };

const invalidFrame: Rejection = { kind: "rejected", code: "invalid_frame" };
const invalidWindow: Rejection = { kind: "rejected", code: "invalid_window" };
const tooLarge: Rejection = { kind: "rejected", code: "window_too_large" };

/** The chat key of a source chat, as the device and the API compute it (target §3). */
function chatKeyOf(chat: r<CanonicalChatRef>): string {
  return digest(CHAT_KEY_DOMAIN, [
    chat.network,
    chat.accountId,
    chat.realmId ?? null,
    chat.conversationId,
  ]);
}

/** Byte bounds, JSON and the frame schema: the one boundary every device frame crosses. */
export function decodeDeviceFrame(
  message: string | r<Uint8Array>,
  maxBytes = MAX_FRAME_BYTES,
): Decoded | Rejection {
  if (typeof message !== "string") return invalidFrame;
  const bytes = Buffer.byteLength(message, "utf8");
  if (bytes > maxBytes) return invalidFrame;
  let value: unknown;
  try {
    value = JSON.parse(message);
  } catch (error) {
    if (error instanceof SyntaxError) return invalidFrame;
    throw error;
  }
  const frame = DeviceFrame(value);
  return frame instanceof ArkErrors
    ? invalidFrame
    : { kind: "frame", frame, bytes };
}

function sameDescriptor(begin: r<WindowBegin>, expected: r<WindowExpectation>) {
  if ("maxMessages" in expected)
    return (
      begin.chatKey === expected.chatKey &&
      begin.messageCount >= 1 &&
      begin.messageCount <= expected.maxMessages
    );
  return (
    begin.chatKey === expected.chatKey &&
    begin.fromSeq === expected.fromSeq &&
    begin.throughSeq === expected.throughSeq &&
    begin.messageCount === expected.messageCount &&
    begin.digest === expected.digest
  );
}

function eventChats(event: r<SourceMessageEvent>): r<CanonicalChatRef>[] {
  return event.kind === "message" && event.replyTo !== undefined
    ? [event.source.chat, event.replyTo.chat]
    : [event.source.chat];
}

/**
 * Admits one window from the device stream (port of the legacy staging-body
 * checks): the descriptor the job was enqueued with, one chat, strictly
 * increasing sequences within the window, no duplicate event or part
 * revision, a bounded buffer, and the count and digest the device declared.
 * After the last events frame come the attachments of its media events.
 */
class WindowAdmission {
  readonly #expected: r<WindowExpectation>;
  readonly #bufferBytes: number;
  readonly #eventIds = new Set<string>();
  readonly #partRevisions = new Set<string>();
  readonly #chats = new Map<string, boolean>();
  /** Message events that carry media, by event id: the events an attachment may name. */
  readonly #mediaEvents = new Set<string>();
  readonly #attachments;
  #events: r<SourceMessageEvent>[] = [];
  #begin: r<WindowBegin> | undefined;
  #hash: Hash | undefined;
  #bytes = 0;
  #last = 0;
  #ended = false;

  constructor(
    expected: r<WindowExpectation>,
    bufferBytes: number,
    attachments: r<AttachmentPolicy> | undefined,
  ) {
    this.#expected = expected;
    this.#bufferBytes = bufferBytes;
    this.#attachments = createAttachmentIntake(attachments);
  }

  begin(frame: r<WindowBegin>): { kind: "ok" } | Rejection {
    if (this.#begin !== undefined || this.#ended) return invalidFrame;
    const senders = new Set(frame.participants.map((item) => item.senderId));
    if (
      !sameDescriptor(frame, this.#expected) ||
      senders.size !== frame.participants.length
    )
      return invalidWindow;
    this.#begin = frame;
    this.#last = frame.fromSeq === 0 ? 0 : frame.fromSeq - 1;
    this.#hash = createHash("sha256")
      .update(WINDOW_DIGEST_DOMAIN)
      .update("\u0000")
      .update("[");
    return { kind: "ok" };
  }

  /** Admits one events frame; `throughSeq` is the last sequence now held, for the ack. */
  events(
    events: r<readonly SourceMessageEvent[]>,
    frameBytes: number,
  ): { kind: "ok"; throughSeq: number } | Rejection {
    const begin = this.#begin;
    if (begin === undefined || this.#ended) return invalidFrame;
    this.#bytes += frameBytes;
    if (this.#bytes > this.#bufferBytes) return tooLarge;
    if (this.#events.length + events.length > begin.messageCount)
      return invalidWindow;
    for (const event of events) {
      if (!this.#admit(begin, event)) return invalidWindow;
    }
    return { kind: "ok", throughSeq: this.#last };
  }

  #admit(begin: r<WindowBegin>, event: r<SourceMessageEvent>): boolean {
    if (
      event.sequence <= this.#last ||
      event.sequence > begin.throughSeq ||
      !eventChats(event).every((chat) => this.#sameChat(begin, chat))
    )
      return false;
    const eventId = JSON.stringify([event.kind, event.eventId]);
    const partRevision = JSON.stringify([
      event.kind,
      event.kind === "delete_message"
        ? sourceParentKey(event.source)
        : sourcePartKey(event.source),
      "revisionId" in event.source ? (event.source.revisionId ?? null) : null,
    ]);
    if (this.#eventIds.has(eventId) || this.#partRevisions.has(partRevision))
      return false;
    this.#eventIds.add(eventId);
    this.#partRevisions.add(partRevision);
    if (event.kind === "message" && event.mediaHandle !== undefined)
      this.#mediaEvents.add(event.eventId);
    this.#last = event.sequence;
    this.#hash!.update(
      `${this.#events.length === 0 ? "" : ","}${canonicalJson(event)}`,
    );
    this.#events.push(event);
    return true;
  }

  /** The chat hashes to the job's chat key and matches the scope context calls will use. */
  #sameChat(begin: r<WindowBegin>, chat: r<CanonicalChatRef>): boolean {
    const key = JSON.stringify([
      chat.network,
      chat.accountId,
      chat.realmId ?? null,
      chat.conversationId,
    ]);
    let same = this.#chats.get(key);
    if (same === undefined) {
      const scope = begin.contextScope.chat;
      same =
        chatKeyOf(chat) === begin.chatKey &&
        scope.network === chat.network &&
        scope.accountId === chat.accountId &&
        scope.conversationId === chat.conversationId;
      this.#chats.set(key, same);
    }
    return same;
  }

  /**
   * Opens an attachment of one of the window's media events, once all its
   * events arrived. It is kept only when its type is usable and it fits what
   * is left of the buffer; otherwise it is skipped whole.
   */
  attachmentBegin(
    frame: r<AttachmentBegin>,
  ): { kind: "kept" | "skipped" } | Rejection {
    const begin = this.#begin;
    if (
      begin === undefined ||
      this.#ended ||
      this.#events.length !== begin.messageCount
    )
      return invalidFrame;
    if (!this.#mediaEvents.has(frame.eventId)) return invalidWindow;
    const opened = this.#attachments.begin(
      frame,
      this.#bufferBytes - this.#bytes,
    );
    if (opened.kind === "kept") this.#bytes += frame.bytes;
    return opened;
  }

  /** One binary frame of the open attachment. */
  attachmentChunk(bytes: r<Uint8Array>): { kind: "ok" } | Rejection {
    return this.#ended ? invalidFrame : this.#attachments.chunk(bytes);
  }

  attachmentEnd(): { kind: "ok" } | Rejection {
    return this.#ended ? invalidFrame : this.#attachments.end();
  }

  /** Ends the window: every declared event arrived and the digest matches. */
  end(): { kind: "admitted"; window: AdmittedWindow } | Rejection {
    const begin = this.#begin;
    if (begin === undefined || this.#ended || this.#attachments.open)
      return invalidFrame;
    this.#ended = true;
    const digested = this.#hash!.update("]").digest("hex");
    if (this.#events.length !== begin.messageCount || digested !== begin.digest)
      return invalidWindow;
    const attachments = this.#attachments.stored();
    return {
      kind: "admitted",
      window: {
        begin,
        events: this.#events,
        bytes: this.#bytes,
        ...(attachments.size === 0 ? {} : { attachments }),
      },
    };
  }

  /** Drops the buffered content and deletes its attachments; the admission accepts nothing afterwards. */
  clear(): void {
    this.#ended = true;
    this.#events = [];
    this.#eventIds.clear();
    this.#partRevisions.clear();
    this.#chats.clear();
    this.#mediaEvents.clear();
    this.#attachments.clear();
  }
}

/** One window's admission; without `attachments` every attachment is skipped. */
export function createWindowAdmission(
  expected: r<WindowExpectation>,
  bufferBytes: number,
  attachments?: r<AttachmentPolicy>,
) {
  return new WindowAdmission(expected, bufferBytes, attachments);
}
