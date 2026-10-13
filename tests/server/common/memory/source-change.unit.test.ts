import {
  checkSourceChange,
  planSourceDelete,
  type StoredRevision,
} from "@server/common/memory/source-change";
import { expect, test } from "bun:test";

const SENT = "2026-10-01T00:01:00.000Z";
const row = (
  revision: string,
  status: StoredRevision["status"],
  sentAt = SENT,
): StoredRevision => ({ revision, status, sent_at: sentAt });

test("a change to a message never stored, or to its current revision, applies", () => {
  expect(checkSourceChange([], { revision: "original" })).toEqual({
    kind: "apply",
  });
  expect(checkSourceChange([], { revision: "r-2", sentAt: SENT })).toEqual({
    kind: "apply",
  });
  const edited = [row("original", "edited"), row("r-2", "present")];
  // The device is ahead: r-3 was never committed, so it may follow r-2.
  for (const revision of ["r-2", "r-3"])
    expect(checkSourceChange(edited, { revision, sentAt: SENT })).toEqual({
      kind: "apply",
    });
});

test("a deleted message refuses every later change as parent_deleted", () => {
  for (const stored of [
    [row("original", "deleted")],
    // A tombstone of a revision never stored has no sent time.
    [row("original", "edited"), row("r-2", "deleted", "")],
  ])
    for (const revision of ["original", "r-2", "r-3"])
      expect(checkSourceChange(stored, { revision })).toEqual({
        kind: "rejected",
        code: "parent_deleted",
      });
});

test("naming a replaced revision, or the original after an edit, is a head_conflict", () => {
  const stored = [
    row("original", "edited"),
    row("r-2", "edited"),
    row("r-3", "present"),
  ];
  for (const revision of ["original", "r-2"])
    expect(checkSourceChange(stored, { revision })).toEqual({
      kind: "rejected",
      code: "head_conflict",
    });
});

test("an edit that moves the message's sent time is a source_time_conflict", () => {
  expect(
    checkSourceChange([row("original", "present")], {
      revision: "r-2",
      sentAt: "2026-10-01T00:02:00.000Z",
    }),
  ).toEqual({ kind: "rejected", code: "source_time_conflict" });
});

test("a delete's receipt key names the change, so each distinct delete gets its own", () => {
  const change = {
    chatKey: "c".repeat(64),
    sourceMessageId: "m-1",
    change: "delete_message" as const,
    revision: "original",
    digest: "d".repeat(64),
  };
  const plan = planSourceDelete(change, 1000, "prefix-1");
  expect(planSourceDelete(change, 2000, "prefix-2").receiptKey).toBe(
    plan.receiptKey,
  );
  for (const other of [
    { ...change, change: "delete_part" as const },
    { ...change, revision: "r-2" },
    { ...change, digest: "e".repeat(64) },
  ])
    expect(planSourceDelete(other, 1000, "prefix-1").receiptKey).not.toBe(
      plan.receiptKey,
    );
  // The receipt first, then the invalidation insert the job counts.
  expect(plan.statements[0]!.sql).toContain("INSERT INTO processing_receipts");
  expect(plan.statements[plan.invalidationIndex]!.sql).toContain(
    "INSERT INTO memory_invalidations",
  );
});
