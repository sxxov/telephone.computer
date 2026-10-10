import { expect, test } from "bun:test";

import {
  IngestReceipt,
  IngestServerFrame,
  MAX_ADMITTED_CONTINUATION_BYTES,
  ClaimAdmittedContinuation,
  ClaimAdmittedContinuationResult,
  ContinueAdmittedBatch,
  AdmittedContinuationAuthority,
  AdmitSavedUploadContinuation,
  AdmitSavedUploadContinuationResult,
  StageDeclaration,
  MAX_UPLOAD_BATCH_BYTES,
  UploadBinding,
  UploadObservationBody,
  type IngestReceipt as IngestReceiptValue,
  type UploadObservationBody as UploadObservationBodyValue,
} from "@telephone/contracts/ingest";
import type { CanonicalChatRef } from "@telephone/contracts/source";

const chat: CanonicalChatRef = {
  network: "whatsapp",
  accountId: "account-1",
  conversationId: "conversation-1",
};

const binding = {
  batchId: "batch-1",
  connectionId: "owner-connection-1",
  connectionGeneration: "generation-1",
  chat,
  leaseId: "lease-1",
  leaseGeneration: 1,
  workerFence: 3,
  declaredBytes: 1,
};

function fillJsonToByteLength(
  value: r<Record<string, unknown>>,
  keys: r<readonly string[]>,
  targetBytes: number,
): Record<string, unknown> {
  const base: Record<string, unknown> = structuredClone(value);
  for (const key of keys) setString(base, key, "a");
  const remaining =
    targetBytes - new TextEncoder().encode(JSON.stringify(base)).byteLength;
  if (remaining < 0)
    throw new Error("Fixture exceeds requested JSON byte length");

  const nullCount = Math.floor(remaining / 6);
  let nullsLeft = nullCount;
  for (const key of keys) {
    const count = Math.min(255, nullsLeft);
    const current = getString(base, key);
    setString(base, key, `${current}${"\u0000".repeat(count)}`);
    nullsLeft -= count;
  }
  if (nullsLeft !== 0)
    throw new Error("Fixture has insufficient opaque ID capacity");

  let asciiLeft = remaining % 6;
  for (const key of keys) {
    const current = getString(base, key);
    if (typeof current !== "string")
      throw new Error("Opaque ID fixture is not a string");
    const count = Math.min(256 - current.length, asciiLeft);
    setString(base, key, `${current}${"a".repeat(count)}`);
    asciiLeft -= count;
  }
  if (asciiLeft !== 0)
    throw new Error("Fixture has insufficient byte adjustment capacity");
  return base;
}

function getString(value: r<Record<string, unknown>>, path: string): string {
  const [parentPath, property] = path.includes(".")
    ? [
        path.slice(0, path.lastIndexOf(".")),
        path.slice(path.lastIndexOf(".") + 1),
      ]
    : ["", path];
  const parent = parentPath === "" ? value : value[parentPath];
  if (typeof parent !== "object" || parent === null || Array.isArray(parent))
    throw new Error("Opaque ID fixture parent is not an object");
  const result = (parent as Record<string, unknown>)[property];
  if (typeof result !== "string")
    throw new Error("Opaque ID fixture is not a string");
  return result;
}

function setString(
  value: wr<Record<string, unknown>>,
  path: string,
  next: string,
): void {
  const [parentPath, property] = path.includes(".")
    ? [
        path.slice(0, path.lastIndexOf(".")),
        path.slice(path.lastIndexOf(".") + 1),
      ]
    : ["", path];
  const parent = parentPath === "" ? value : value[parentPath];
  if (typeof parent !== "object" || parent === null || Array.isArray(parent))
    throw new Error("Opaque ID fixture parent is not an object");
  if (parentPath === "") {
    (value as Record<string, unknown>)[property] = next;
  } else {
    (value[parentPath] as Record<string, unknown>)[property] = next;
  }
}

test("admitted continuation claims are strict and byte bounded", () => {
  const claim = {
    version: 1,
    operationId: "operation-1",
    batchId: "batch-1",
    windowId: "1",
    windowIdentityDigest: "1".repeat(64),
    bodySha256: "2".repeat(64),
    reservationId: "reservation-1",
  };
  const exact = fillJsonToByteLength(
    claim,
    ["operationId", "batchId", "reservationId"],
    MAX_ADMITTED_CONTINUATION_BYTES,
  );
  expect(new TextEncoder().encode(JSON.stringify(exact)).byteLength).toBe(4096);
  expect(ClaimAdmittedContinuation.allows(exact)).toBe(true);

  const oversized = fillJsonToByteLength(
    claim,
    ["operationId", "batchId", "reservationId"],
    MAX_ADMITTED_CONTINUATION_BYTES + 1,
  );
  expect(new TextEncoder().encode(JSON.stringify(oversized)).byteLength).toBe(
    4097,
  );
  expect(ClaimAdmittedContinuation.allows(oversized)).toBe(false);
  expect(ClaimAdmittedContinuation.allows({ ...claim, scope: {} })).toBe(false);
  expect(ClaimAdmittedContinuation.allows({ ...claim, workerFence: 4 })).toBe(
    false,
  );
  expect(ClaimAdmittedContinuation.allows({ ...claim, windowId: "01" })).toBe(
    false,
  );
});

test("continuation claim results and compact authority reject scope and grant echoes", () => {
  const claimed = {
    kind: "claimed",
    batchId: "batch-1",
    scopeId: "1",
    windowId: "2",
    windowAfter: "0",
    windowThrough: "2",
    windowIdentityDigest: "1".repeat(64),
    subsetAfter: "0",
    subsetThrough: "2",
    encoderVersion: 1,
    bodySha256: "2".repeat(64),
    bodyBytes: 128,
    observationCount: 1,
    continuationId: "3".repeat(64),
    reservationId: "reservation-1",
    workerFence: 4,
    reservationUntil: "2026-10-07T12:00:00Z",
    resource: {
      slotId: "slot-1",
      workerId: "worker-1",
      machineId: "machine-1",
      volumeId: "volume-1",
      resourceGeneration: 1,
    },
  };
  const exact = fillJsonToByteLength(
    claimed,
    [
      "batchId",
      "reservationId",
      "resource.slotId",
      "resource.workerId",
      "resource.machineId",
      "resource.volumeId",
    ],
    MAX_ADMITTED_CONTINUATION_BYTES,
  );
  expect(ClaimAdmittedContinuationResult.allows(exact)).toBe(true);
  const oversizedResult = fillJsonToByteLength(
    claimed,
    [
      "batchId",
      "reservationId",
      "resource.slotId",
      "resource.workerId",
      "resource.machineId",
      "resource.volumeId",
    ],
    MAX_ADMITTED_CONTINUATION_BYTES + 1,
  );
  expect(ClaimAdmittedContinuationResult.allows(oversizedResult)).toBe(false);
  expect(
    ClaimAdmittedContinuationResult.allows({ ...claimed, scope: {} }),
  ).toBe(false);
  expect(
    ClaimAdmittedContinuationResult.allows({
      kind: "source_changed",
      bodyJson: "must not echo saved bytes",
    }),
  ).toBe(false);

  const authority = {
    kind: "continuation_ready",
    batchId: "batch-1",
    scopeId: "1",
    windowId: "2",
    windowAfter: "0",
    windowThrough: "2",
    windowIdentityDigest: "1".repeat(64),
    subsetAfter: "0",
    subsetThrough: "2",
    encoderVersion: 1,
    bodySha256: "2".repeat(64),
    bodyBytes: 128,
    observationCount: 1,
    continuationId: "3".repeat(64),
    lookupDigest: "4".repeat(64),
    bindingDigest: "5".repeat(64),
    memberDigest: "6".repeat(64),
    executionDigest: "7".repeat(64),
  };
  expect(
    new TextEncoder().encode(JSON.stringify(authority)).byteLength,
  ).toBeLessThanOrEqual(MAX_ADMITTED_CONTINUATION_BYTES);
  expect(AdmittedContinuationAuthority.allows(authority)).toBe(true);
  expect(
    AdmittedContinuationAuthority.allows({ ...authority, grant: {} }),
  ).toBe(false);
  expect(
    AdmittedContinuationAuthority.allows({ ...authority, scope: {} }),
  ).toBe(false);
});

test("saved upload continuation RPC variants remain distinct from stage admission", () => {
  const declaration = {
    version: 1,
    kind: "declare",
    operationId: "operation-1",
    batchId: "batch-1",
    leaseId: "lease-1",
    leaseGeneration: 3,
    scopeId: "1",
    windowId: "2",
    windowAfter: "0",
    windowThrough: "2",
    windowIdentityDigest: "1".repeat(64),
    subsetAfter: "0",
    subsetThrough: "2",
    encoderVersion: 1,
    bodySha256: "2".repeat(64),
    bodyBytes: 128,
    observationCount: 1,
  };
  expect(StageDeclaration.allows(declaration)).toBe(true);

  const frame = {
    version: 1,
    kind: "continue_admitted_batch",
    operationId: "operation-1",
    continuationId: "1".repeat(64),
    batchId: "batch-1",
    bodySha256: "2".repeat(64),
    leaseId: "lease-1",
    leaseGeneration: 3,
  };
  expect(ContinueAdmittedBatch.allows(frame)).toBe(true);
  expect(StageDeclaration.allows(frame)).toBe(false);
  expect(ContinueAdmittedBatch.allows({ ...frame, declaration: {} })).toBe(
    false,
  );

  const bind = {
    kind: "bind_saved_upload",
    grantId: "grant-1",
    socketId: "socket-1",
    frame,
    leaseRemainingMs: 30_000,
  };
  const verify = {
    kind: "verify_saved_body",
    grantId: "grant-1",
    socketId: "socket-1",
    continuationId: "1".repeat(64),
    batchId: "batch-1",
    bodySha256: "2".repeat(64),
    bodyBytes: 128,
    observationCount: 1,
    memberDigest: "3".repeat(64),
    leaseId: "lease-1",
    leaseGeneration: 3,
  };
  expect(AdmitSavedUploadContinuation.allows(bind)).toBe(true);
  expect(AdmitSavedUploadContinuation.allows(verify)).toBe(true);
  expect(
    AdmitSavedUploadContinuation.allows({ ...bind, declaration: {} }),
  ).toBe(false);
  expect(
    AdmitSavedUploadContinuation.allows({ ...verify, stage: "declare" }),
  ).toBe(false);
  expect(
    AdmitSavedUploadContinuationResult.allows({
      kind: "saved_body_received",
      continuationId: "1".repeat(64),
      batchId: "batch-1",
      bodySha256: "2".repeat(64),
      workerFence: 3,
    }),
  ).toBe(true);
  expect(
    AdmitSavedUploadContinuationResult.allows({
      kind: "continuation_ready",
      batchId: "batch-1",
      scope: {},
    }),
  ).toBe(false);
});

test("upload binding bounds bytes and fence values without accepting identity claims", () => {
  expect(UploadBinding.allows(binding)).toBe(true);
  expect(
    UploadBinding.allows({ ...binding, declaredBytes: MAX_UPLOAD_BATCH_BYTES }),
  ).toBe(true);
  expect(
    UploadBinding.allows({
      ...binding,
      declaredBytes: MAX_UPLOAD_BATCH_BYTES + 1,
    }),
  ).toBe(false);
  expect(UploadBinding.allows({ ...binding, declaredBytes: 0 })).toBe(false);
  expect(UploadBinding.allows({ ...binding, workerFence: -1 })).toBe(false);
  expect(
    UploadBinding.allows({
      ...binding,
      leaseGeneration: Number.MAX_SAFE_INTEGER + 1,
    }),
  ).toBe(false);
  expect(UploadBinding.allows({ ...binding, tenantId: "forged" })).toBe(false);
  expect(UploadBinding.allows({ ...binding, leaseId: "" })).toBe(false);
  expect(
    UploadBinding.allows({
      batchId: binding.batchId,
      connectionId: binding.connectionId,
      chat: binding.chat,
      leaseId: binding.leaseId,
      leaseGeneration: binding.leaseGeneration,
      workerFence: binding.workerFence,
      declaredBytes: binding.declaredBytes,
    }),
  ).toBe(false);
});

test("source observation v2 binds a canonical account window and four event kinds", () => {
  const body = {
    version: 2,
    connectionId: "owner-connection-1",
    connectionGeneration: "generation-1",
    chat,
    after: "0",
    through: "9223372036854775807",
    observations: [
      {
        kind: "message",
        sequence: "1",
        eventId: "$event-1:telephone.local",
        source: { chat, messageId: "message-1", partId: "" },
        observedAt: null,
        senderId: "sender-1",
        text: "first source message",
        sourceTimestamp: "2026-09-30T08:00:00Z",
        originalMessageAt: null,
        replyTo: { chat, messageId: "reply-target" },
        mediaHandle: "local-media-1",
      },
      {
        kind: "edit",
        sequence: "2",
        eventId: "$event-2:telephone.local",
        source: { chat, messageId: "message-1", revisionId: "revision-1" },
        observedAt: "2026-09-30T08:00:01.123456789Z",
        text: "corrected source message",
      },
      {
        kind: "delete_part",
        sequence: "3",
        eventId: "$event-3:telephone.local",
        source: { chat, messageId: "message-1", partId: "" },
        observedAt: null,
      },
      {
        kind: "delete_message",
        sequence: "4",
        eventId: "$event-4:telephone.local",
        source: { chat, messageId: "message-2" },
        observedAt: "2026-09-30T08:00:03.000000001Z",
      },
    ],
  } satisfies UploadObservationBodyValue;

  expect(UploadObservationBody.allows(body)).toBe(true);
  const parsed = UploadObservationBody.assert(body);
  expect(parsed.observations).toHaveLength(4);
  expect(parsed.observations[0]?.kind).toBe("message");
});

test("source observation v2 sequence values use positive signed int64 decimals", () => {
  const body = {
    version: 2,
    connectionId: "owner-connection-1",
    connectionGeneration: "generation-1",
    chat,
    after: "9223372036854775806",
    through: "9223372036854775807",
    observations: [
      {
        kind: "message",
        sequence: "9223372036854775807",
        eventId: "$event-max:telephone.local",
        source: { chat, messageId: "message-max" },
        observedAt: null,
        senderId: "sender-1",
        text: "maximum sequence",
        sourceTimestamp: "2026-09-30T08:00:00.1Z",
        originalMessageAt: null,
      },
    ],
  } satisfies UploadObservationBodyValue;

  expect(UploadObservationBody.allows(body)).toBe(true);
  expect(
    UploadObservationBody.allows({ ...body, after: "9223372036854775808" }),
  ).toBe(false);
  expect(
    UploadObservationBody.allows({ ...body, through: "9223372036854775808" }),
  ).toBe(false);
  expect(
    UploadObservationBody.allows({
      ...body,
      observations: [
        { ...body.observations[0], sequence: "9223372036854775808" },
      ],
    }),
  ).toBe(false);
  expect(UploadObservationBody.allows({ ...body, after: "00" })).toBe(false);
  expect(UploadObservationBody.allows({ ...body, after: "1.0" })).toBe(false);
});

test("source observation v2 preserves exact UTC timestamps and qualified WhatsApp time", () => {
  const message = {
    kind: "message",
    sequence: "1",
    eventId: "$event-1:telephone.local",
    source: { chat, messageId: "message-1" },
    observedAt: null,
    senderId: "sender-1",
    text: "timestamp precision",
    sourceTimestamp: "2026-09-30T08:00:00.123456789Z",
    originalMessageAt: "2026-09-30T08:00:00.123456789Z",
  } satisfies UploadObservationBodyValue["observations"][number];
  const body = {
    version: 2,
    connectionId: "owner-connection-1",
    connectionGeneration: "generation-1",
    chat,
    after: "0",
    through: "1",
    observations: [message],
  } satisfies UploadObservationBodyValue;

  expect(UploadObservationBody.allows(body)).toBe(true);
  const parsedMessage = UploadObservationBody.assert(body).observations[0];
  expect(parsedMessage?.kind).toBe("message");
  if (parsedMessage?.kind !== "message") {
    throw new Error("Message fixture changed event kind during validation");
  }
  expect(parsedMessage.sourceTimestamp).toBe(message.sourceTimestamp);
  expect(parsedMessage.originalMessageAt).toBe(message.originalMessageAt);
  for (const timestamp of [
    "2026-09-30T08:00:00Z",
    "2026-09-30T08:00:00.1Z",
    "2026-09-30T08:00:00.123456789Z",
  ]) {
    expect(
      UploadObservationBody.allows({
        ...body,
        observations: [
          {
            ...message,
            sourceTimestamp: timestamp,
            originalMessageAt: timestamp,
          },
        ],
      }),
    ).toBe(true);
  }
  for (const timestamp of [
    "2026-09-30T08:00:00+00:00",
    "2026-09-30T16:00:00.123456789+08:00",
    "2026-02-30T08:00:00Z",
    "2026-09-30T08:00:00.1234567890Z",
  ]) {
    expect(
      UploadObservationBody.allows({
        ...body,
        observations: [
          {
            ...message,
            sourceTimestamp: timestamp,
            originalMessageAt: timestamp,
          },
        ],
      }),
    ).toBe(false);
  }
  expect(
    UploadObservationBody.allows({
      ...body,
      observations: [
        { ...message, originalMessageAt: "2026-09-30T08:00:00.123456788Z" },
      ],
    }),
  ).toBe(false);
  expect(
    UploadObservationBody.allows({
      ...body,
      observations: [
        {
          ...message,
          source: {
            ...message.source,
            chat: { ...chat, network: "instagram" },
          },
        },
      ],
    }),
  ).toBe(false);
  expect(
    UploadObservationBody.allows({
      ...body,
      observations: [{ ...message, originalMessageAt: null }],
    }),
  ).toBe(true);
});

test("source observation v2 deletion and edit shapes preserve absent versus empty parts", () => {
  const envelope = {
    version: 2,
    connectionId: "owner-connection-1",
    connectionGeneration: "generation-1",
    chat,
    after: "0",
    through: "4",
  };
  const edit = {
    kind: "edit",
    sequence: "1",
    eventId: "$event-1:telephone.local",
    source: { chat, messageId: "message-1", revisionId: "revision-1" },
    observedAt: null,
  };
  const partDelete = {
    kind: "delete_part",
    sequence: "2",
    eventId: "$event-2:telephone.local",
    source: { chat, messageId: "message-1", partId: "" },
    observedAt: null,
  };
  const messageDelete = {
    kind: "delete_message",
    sequence: "3",
    eventId: "$event-3:telephone.local",
    source: { chat, messageId: "message-1" },
    observedAt: null,
  };
  expect(
    UploadObservationBody.allows({
      ...envelope,
      observations: [edit, partDelete, messageDelete],
    }),
  ).toBe(true);
  expect(
    UploadObservationBody.allows({
      ...envelope,
      observations: [{ ...edit, source: { chat, messageId: "message-1" } }],
    }),
  ).toBe(false);
  expect(
    UploadObservationBody.allows({
      ...envelope,
      observations: [
        {
          ...edit,
          source: {
            ...edit.source,
            upstreamPayload: "must not cross staging boundary",
          },
        },
      ],
    }),
  ).toBe(false);
  expect(
    UploadObservationBody.allows({
      ...envelope,
      observations: [
        { ...partDelete, source: { chat, messageId: "message-1" } },
      ],
    }),
  ).toBe(false);
  expect(
    UploadObservationBody.allows({
      ...envelope,
      observations: [
        {
          ...messageDelete,
          source: { chat, messageId: "message-1", partId: "" },
        },
      ],
    }),
  ).toBe(false);
  expect(
    UploadObservationBody.allows({
      ...envelope,
      observations: [
        {
          ...partDelete,
          source: { ...partDelete.source, revisionId: "rev-1" },
        },
      ],
    }),
  ).toBe(false);
  expect(
    UploadObservationBody.allows({
      ...envelope,
      observations: [
        {
          kind: "message",
          sequence: "4",
          eventId: "$event-4:telephone.local",
          source: { chat, messageId: "message-2", revisionId: "rev-1" },
          observedAt: null,
          senderId: "sender-1",
          text: "invalid revision on message",
          sourceTimestamp: "2026-09-30T08:00:00Z",
          originalMessageAt: null,
        },
      ],
    }),
  ).toBe(false);
  expect(
    UploadObservationBody.allows({
      ...envelope,
      observations: [
        {
          ...messageDelete,
          source: { ...messageDelete.source, revisionId: "rev-1" },
        },
      ],
    }),
  ).toBe(false);
  expect(
    UploadObservationBody.allows({
      ...envelope,
      observations: [{ ...messageDelete, text: "deleted body" }],
    }),
  ).toBe(false);
  expect(
    UploadObservationBody.allows({
      ...envelope,
      observations: [{ ...partDelete, text: "deleted part body" }],
    }),
  ).toBe(false);
  expect(
    UploadObservationBody.allows({
      ...envelope,
      observations: [{ ...messageDelete, observedAt: undefined }],
    }),
  ).toBe(false);
});

test("source observation v2 rejects foreign fields and unbounded values", () => {
  const message = {
    kind: "message",
    sequence: "1",
    eventId: "$event-1:telephone.local",
    source: { chat, messageId: "message-1" },
    observedAt: null,
    senderId: "sender-1",
    text: "text",
    sourceTimestamp: "2026-09-30T08:00:00Z",
    originalMessageAt: null,
  };
  const body = {
    version: 2,
    connectionId: "owner-connection-1",
    connectionGeneration: "generation-1",
    chat,
    after: "0",
    through: "1",
    observations: [message],
  };

  expect(UploadObservationBody.allows(body)).toBe(true);
  expect(UploadObservationBody.allows({ ...body, version: 1 })).toBe(false);
  expect(UploadObservationBody.allows({ ...body, tenantId: "forged" })).toBe(
    false,
  );
  expect(
    UploadObservationBody.allows({ ...body, connectionGeneration: "" }),
  ).toBe(false);
  expect(
    UploadObservationBody.allows({
      ...body,
      chat: { ...chat, realmId: "realm-a" },
    }),
  ).toBe(true);
  expect(
    UploadObservationBody.allows({
      ...body,
      observations: [{ ...message, sequence: "0" }],
    }),
  ).toBe(false);
  expect(
    UploadObservationBody.allows({
      ...body,
      observations: [{ ...message, text: "x".repeat(32_001) }],
    }),
  ).toBe(false);
  expect(
    UploadObservationBody.allows({
      ...body,
      observations: [{ ...message, observedAt: "2026-09-30T08:00:00.000Z" }],
    }),
  ).toBe(true);
});

test("receipts distinguish scratch acknowledgement from durable commit", () => {
  const received: IngestReceiptValue = IngestReceipt.assert({
    kind: "received",
    batchId: "batch-1",
    workerFence: 3,
    reservationUntil: "2026-09-28T12:00:00Z",
  });
  const committed: IngestReceiptValue = IngestReceipt.assert({
    kind: "committed",
    batchId: "batch-1",
    receiptId: "receipt-1",
  });

  expect(received.kind).toBe("received");
  if (committed.kind === "committed") {
    expect(committed.receiptId).toBe("receipt-1");
  }

  expect(IngestReceipt.allows({ kind: "received", batchId: "batch-1" })).toBe(
    false,
  );
  expect(
    IngestReceipt.allows({
      kind: "committed",
      batchId: "batch-1",
      receiptId: "receipt-1",
      rawText: "must not echo",
    }),
  ).toBe(false);
  expect(IngestReceipt.allows({ kind: "failed", batchId: "batch-1" })).toBe(
    false,
  );
  expect(
    IngestReceipt.allows({
      kind: "reupload_required",
      batchId: "batch-1",
    }),
  ).toBe(true);
});

test("terminal ready frames carry only exact batch and body digest correlation", () => {
  const hint: typeof IngestServerFrame.infer = {
    kind: "terminal_ready",
    batchId: "batch opaque/α",
    bodySha256: "0123456789abcdef".repeat(4),
  };

  expect(IngestServerFrame.allows(hint)).toBe(true);
  const parsed = IngestServerFrame.assert(hint);
  expect(parsed).toEqual(hint);

  for (const invalid of [
    { ...hint, batchId: "" },
    { ...hint, batchId: "x".repeat(257) },
    { ...hint, batchId: undefined },
    { ...hint, bodySha256: "0".repeat(63) },
    { ...hint, bodySha256: "A".repeat(64) },
    { ...hint, bodySha256: "g".repeat(64) },
    { ...hint, bodySha256: undefined },
    { ...hint, rawText: "private message text" },
    { ...hint, body: { text: "private message text" } },
    { ...hint, receiptId: "durable-receipt" },
    { ...hint, unknown: "extra field" },
  ]) {
    expect(IngestServerFrame.allows(invalid)).toBe(false);
  }
});
