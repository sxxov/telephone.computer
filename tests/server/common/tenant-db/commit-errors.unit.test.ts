import { isStaleFence } from "@server/common/tenant-db/queries/fences";
import { isReceiptConflict } from "@server/common/tenant-db/queries/receipts";
import { expect, test } from "bun:test";

const local = {
  code: "SQLITE_CONSTRAINT",
  message: "SQLITE_CONSTRAINT: SQLITE_CONSTRAINT: tenant_write_fence_lost",
  cause: { code: "SQLITE_CONSTRAINT_TRIGGER" },
};

test("the commit guard's abort is recognised by its RAISE message, locally and over Hrana", () => {
  expect(isStaleFence(local)).toBe(true);
  // Hrana reports the extended code or the primary one, with the message.
  expect(
    isStaleFence({
      code: "SQLITE_CONSTRAINT_TRIGGER",
      message: "tenant_write_fence_lost",
    }),
  ).toBe(true);
  expect(
    isStaleFence({
      code: "SQLITE_CONSTRAINT",
      message: "tenant_write_fence_lost",
    }),
  ).toBe(true);
  expect(isStaleFence(new Error("wrapped", { cause: local }))).toBe(true);
  // Another trigger, or the right text under another code, is not a stale fence.
  for (const other of [
    { code: "SQLITE_CONSTRAINT_TRIGGER", message: "tenant_calendar_immutable" },
    { code: "SQLITE_ERROR", message: "tenant_write_fence_lost" },
    "tenant_write_fence_lost",
    null,
  ])
    expect(isStaleFence(other)).toBe(false);
});

test("a second receipt for one extraction key is recognised; other uniqueness failures are not", () => {
  expect(
    isReceiptConflict({
      code: "SQLITE_CONSTRAINT",
      message:
        "SQLITE_CONSTRAINT: UNIQUE constraint failed: processing_receipts.extraction_key",
    }),
  ).toBe(true);
  expect(
    isReceiptConflict({
      code: "SQLITE_CONSTRAINT_PRIMARYKEY",
      message: "UNIQUE constraint failed: processing_receipts.extraction_key",
    }),
  ).toBe(true);
  expect(
    isReceiptConflict({
      code: "SQLITE_CONSTRAINT",
      message: "UNIQUE constraint failed: memories.id",
    }),
  ).toBe(false);
});
