import { expect, test } from "bun:test";

import {
  IngestReceipt,
  IngestServerFrame,
  MAX_UPLOAD_BATCH_BYTES,
  UploadBinding,
  UploadObservationBody,
  type IngestReceipt as IngestReceiptValue,
  type UploadObservationBody as UploadObservationBodyValue,
} from "../../packages/contracts/src/ingest";
import type { CanonicalChatRef } from "../../packages/contracts/src/source";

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
