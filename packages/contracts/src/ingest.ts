import { type } from "arktype";

import { LocalRecentSequence, MAX_LOCAL_TEXT_LENGTH } from "./connector.js";
import {
  CanonicalChatRef,
  MAX_OPAQUE_ID_LENGTH,
  OpaqueId,
  SourceMessageRef,
} from "./source.js";

export const MAX_UPLOAD_BATCH_BYTES = 1_048_576;

const NonnegativeSafeInteger = type("number.integer >= 0").atMost(
  Number.MAX_SAFE_INTEGER,
);

export const UploadBinding = type({
  "+": "reject",
  batchId: OpaqueId,
  connectionId: OpaqueId,
  connectionGeneration: OpaqueId,
  chat: CanonicalChatRef,
  leaseId: OpaqueId,
  leaseGeneration: NonnegativeSafeInteger,
  workerFence: NonnegativeSafeInteger,
  declaredBytes: type("number.integer > 0").atMost(MAX_UPLOAD_BATCH_BYTES),
});

export type UploadBinding = typeof UploadBinding.infer;

export const NativeUtcInstant = type("string.date.iso")
  .matching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/)
  .narrow(
    (value: r<string>) =>
      new Date(value).toISOString().slice(0, 19) === value.slice(0, 19),
  );
const ObservationIdentity = type({
  sequence: LocalRecentSequence,
  eventId: OpaqueId,
  observedAt: NativeUtcInstant.or("null"),
});
const UploadObservation = ObservationIdentity.merge({
  "+": "reject",
  kind: "'message'",
  source: SourceMessageRef.omit("revisionId"),
  senderId: OpaqueId,
  sourceTimestamp: NativeUtcInstant,
  originalMessageAt: NativeUtcInstant.or("null"),
  text: type("string").atMostLength(MAX_LOCAL_TEXT_LENGTH),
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
    ObservationIdentity.merge({
      "+": "reject",
      kind: "'edit'",
      source: SourceMessageRef.merge({ "+": "reject", revisionId: OpaqueId }),
      "text?": type("string").atMostLength(MAX_LOCAL_TEXT_LENGTH),
    }),
  )
  .or(
    ObservationIdentity.merge({
      "+": "reject",
      kind: "'delete_part'",
      source: SourceMessageRef.omit("revisionId").merge({
        "+": "reject",
        partId: type("string").atMostLength(MAX_OPAQUE_ID_LENGTH),
      }),
    }),
  )
  .or(
    ObservationIdentity.merge({
      "+": "reject",
      kind: "'delete_message'",
      source: SourceMessageRef.omit("partId", "revisionId"),
    }),
  );

export const UploadObservationBody = type({
  "+": "reject",
  version: "2",
  connectionId: OpaqueId,
  connectionGeneration: OpaqueId,
  chat: CanonicalChatRef,
  after: LocalRecentSequence.or("'0'"),
  through: LocalRecentSequence,
  observations: UploadObservation.array().atLeastLength(1).atMostLength(100),
});

export type UploadObservationBody = typeof UploadObservationBody.infer;

export const IngestReceipt = type({
  "+": "reject",
  kind: "'received'",
  batchId: OpaqueId,
  workerFence: NonnegativeSafeInteger,
  reservationUntil: "string.date.iso",
})
  .or({
    "+": "reject",
    kind: "'committed'",
    batchId: OpaqueId,
    receiptId: OpaqueId,
  })
  .or({
    "+": "reject",
    kind: "'reupload_required'",
    batchId: OpaqueId,
  })
  .or({
    "+": "reject",
    kind: "'failed'",
    batchId: OpaqueId,
    retryable: "boolean",
  });

export type IngestReceipt = typeof IngestReceipt.infer;
