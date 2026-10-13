import { type } from "arktype";
import { MAX_LOCAL_TEXT_LENGTH } from "../connector";
import {
  LocalContextChat,
  LocalOwnerContextQuery,
  LocalOwnerContextResult,
} from "../context";
import { MAX_FRAME_EVENTS, MAX_WINDOW_PARTICIPANTS } from "../limits";
import { ChatKey } from "../primitives";
import { HexSha256 } from "../upload";
import {
  LocalSourceInstanceId,
  MAX_OPAQUE_ID_LENGTH,
  OpaqueId,
  SourceMessageRef,
} from "../source";

/**
 * The window digest is SHA-256 over this domain, a NUL byte and the canonical
 * JSON (sorted keys, no whitespace) of the window's source message events as
 * one array, in stream order. The device sends it with the window descriptor.
 */
export const WINDOW_DIGEST_DOMAIN = "window.v1";

const Count = type("number.integer >= 0").atMost(Number.MAX_SAFE_INTEGER);
const Sequence = type("number.integer > 0").atMost(Number.MAX_SAFE_INTEGER);
const UtcInstant = type("string.date.iso")
  .matching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/)
  .narrow(
    (value: r<string>) =>
      new Date(value).toISOString().slice(0, 19) === value.slice(0, 19),
  );
const MessageText = type("string").atMostLength(MAX_LOCAL_TEXT_LENGTH);
const CallId = type("string").matching(/^[A-Za-z0-9_-]{1,64}$/);

const EventIdentity = type({
  sequence: Sequence,
  eventId: OpaqueId,
  observedAt: UtcInstant.or("null"),
});

/** One message, edit or delete as the device streams it (the legacy upload observation). */
export const SourceMessageEvent = EventIdentity.merge({
  "+": "reject",
  kind: "'message'",
  source: SourceMessageRef.omit("revisionId"),
  senderId: OpaqueId,
  sourceTimestamp: UtcInstant,
  originalMessageAt: UtcInstant.or("null"),
  text: MessageText,
  "replyTo?": SourceMessageRef,
  "mediaHandle?": OpaqueId,
})
  .narrow(
    (
      event: r<{
        source: { chat: { network: string } };
        sourceTimestamp: string;
        originalMessageAt: string | null;
      }>,
    ) =>
      event.originalMessageAt === null ||
      (event.source.chat.network === "whatsapp" &&
        event.originalMessageAt === event.sourceTimestamp),
  )
  .or(
    EventIdentity.merge({
      "+": "reject",
      kind: "'edit'",
      source: SourceMessageRef.merge({ "+": "reject", revisionId: OpaqueId }),
      "text?": MessageText,
    }),
  )
  .or(
    EventIdentity.merge({
      "+": "reject",
      kind: "'delete_part'",
      source: SourceMessageRef.omit("revisionId").merge({
        "+": "reject",
        partId: type("string").atMostLength(MAX_OPAQUE_ID_LENGTH),
      }),
    }),
  )
  .or(
    EventIdentity.merge({
      "+": "reject",
      kind: "'delete_message'",
      source: SourceMessageRef.omit("partId", "revisionId"),
    }),
  );
export type SourceMessageEvent = typeof SourceMessageEvent.infer;

const Participant = type({
  "+": "reject",
  senderId: OpaqueId,
  displayName: type("string").atMostLength(MAX_OPAQUE_ID_LENGTH),
});

/** The device's local source scope that context queries echo (legacy local owner context). */
const ContextScope = type({
  "+": "reject",
  connectionId: LocalSourceInstanceId,
  generation: LocalSourceInstanceId,
  chat: LocalContextChat,
});

const WindowBegin = type({
  "+": "reject",
  kind: "'window_begin'",
  chatKey: ChatKey,
  fromSeq: Count,
  throughSeq: Count,
  messageCount: Count,
  digest: HexSha256,
  selfSenderIds: OpaqueId.array().atMostLength(MAX_WINDOW_PARTICIPANTS),
  participants: Participant.array().atMostLength(MAX_WINDOW_PARTICIPANTS),
  contextScope: ContextScope,
}).narrow((frame) => frame.throughSeq >= frame.fromSeq);
export type WindowBegin = typeof WindowBegin.infer;

/** Frames a device sends to its job's worker. */
export const DeviceFrame = WindowBegin.or({
  "+": "reject",
  kind: "'events'",
  sourceMessageEvents: SourceMessageEvent.array()
    .atLeastLength(1)
    .atMostLength(MAX_FRAME_EVENTS),
})
  .or({ "+": "reject", kind: "'window_end'" })
  // A history job's device answers `next_window` with this when it can no longer supply that window.
  .or({ "+": "reject", kind: "'window_unavailable'" })
  .or({
    "+": "reject",
    kind: "'context_result'",
    callId: CallId,
    result: LocalOwnerContextResult,
  })
  .or({
    "+": "reject",
    kind: "'draft'",
    draftRevision: Count,
    text: MessageText,
    instruction: MessageText,
  });
export type DeviceFrame = typeof DeviceFrame.infer;

export const WorkerErrorCode = type(
  "'invalid_frame' | 'invalid_window' | 'window_too_large' | 'lease_lost' | 'worker_error'",
);
export type WorkerErrorCode = typeof WorkerErrorCode.infer;

/**
 * Frames a worker sends to the device; devices read them with parseResponse.
 * A history job asks for its windows one at a time with `next_window`; the
 * device streams that window (or answers `window_unavailable`). A history job
 * that ends without `done` was requeued from its checkpoint and closes with
 * 1013: the device asks for a new ticket for the same job.
 */
export const WorkerFrame = type({ "+": "reject", kind: "'ready'" })
  .or({ "+": "reject", kind: "'ack'", throughSeq: Count })
  .or({
    "+": "reject",
    kind: "'next_window'",
    windowIndex: Count,
    fromSeq: Count,
    throughSeq: Count,
    messageCount: Count,
    digest: HexSha256,
  })
  .or({
    "+": "reject",
    kind: "'context_call'",
    callId: CallId,
    query: LocalOwnerContextQuery,
  })
  .or({
    "+": "reject",
    kind: "'progress'",
    step: type(/^[a-z_]{1,32}$/),
    count: Count,
  })
  .or({
    "+": "reject",
    kind: "'done'",
    summary: { "+": "reject", processedCount: Count },
  })
  .or({
    "+": "reject",
    kind: "'refined'",
    draftRevision: Count,
    text: MessageText,
  })
  .or({ "+": "reject", kind: "'error'", code: WorkerErrorCode });
export type WorkerFrame = typeof WorkerFrame.infer;
