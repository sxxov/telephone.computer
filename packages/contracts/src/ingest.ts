import { type } from "arktype";

import { CanonicalChatRef, OpaqueId } from "./source.js";

export const MAX_UPLOAD_BATCH_BYTES = 1_048_576;

const NonnegativeSafeInteger = type("number.integer >= 0").atMost(
  Number.MAX_SAFE_INTEGER,
);

export const UploadBinding = type({
  "+": "reject",
  batchId: OpaqueId,
  connectionId: OpaqueId,
  chat: CanonicalChatRef,
  leaseId: OpaqueId,
  leaseGeneration: NonnegativeSafeInteger,
  workerFence: NonnegativeSafeInteger,
  declaredBytes: type("number.integer > 0").atMost(MAX_UPLOAD_BATCH_BYTES),
});

export type UploadBinding = typeof UploadBinding.infer;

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
