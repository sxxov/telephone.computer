import { expect, test } from "bun:test";

import {
  IngestReceipt,
  MAX_UPLOAD_BATCH_BYTES,
  UploadBinding,
  type IngestReceipt as IngestReceiptValue,
} from "../../packages/contracts/src/ingest";

const chat = {
  network: "whatsapp",
  accountId: "account-1",
  conversationId: "conversation-1",
};

const binding = {
  batchId: "batch-1",
  connectionId: "owner-connection-1",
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
