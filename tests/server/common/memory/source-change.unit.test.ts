import {
  checkSourceChange,
  checkSourceEdit,
  planSourceDelete,
  planSourceEdit,
  type StoredRevision,
} from "@server/common/memory/source-change";
import { expect, test } from "bun:test";

const SENT = "2026-10-01T00:01:00.000Z";
const row = (
  revision: string,
  status: StoredRevision["status"],
  order: number | null = null,
  sentAt = SENT,
): StoredRevision => ({
  revision,
  status,
  sent_at: sentAt,
  revision_order: order,
});

test("a delete of a message never stored, or of its current revision, applies", () => {
  expect(checkSourceChange([], { revision: "original" })).toEqual({
    kind: "apply",
  });
  const edited = [row("original", "edited"), row("r-2", "present", 1)];
  // The device is ahead: r-3 was never stored, so it may follow r-2.
  for (const revision of ["r-2", "r-3"])
    expect(checkSourceChange(edited, { revision })).toEqual({ kind: "apply" });
});

test("a deleted message refuses every later change as parent_deleted", () => {
  for (const stored of [
    [row("original", "deleted")],
    // A tombstone of a revision never stored has no sent time.
    [row("original", "edited"), row("r-2", "deleted", 1, "")],
  ]) {
    for (const revision of ["original", "r-2", "r-3"])
      expect(checkSourceChange(stored, { revision })).toEqual({
        kind: "rejected",
        code: "parent_deleted",
      });
    expect(
      checkSourceEdit(stored, { revision: "r-3", revisionOrder: 3 }),
    ).toEqual({
      kind: "rejected",
      code: "parent_deleted",
    });
  }
});

test("a delete naming a replaced revision, or the original after an edit, is a head_conflict", () => {
  const stored = [
    row("original", "edited"),
    row("r-2", "edited", 1),
    row("r-3", "present", 2),
  ];
  for (const revision of ["original", "r-2"])
    expect(checkSourceChange(stored, { revision })).toEqual({
      kind: "rejected",
      code: "head_conflict",
    });
});

test("an edit applies above every ordered revision, and is stale at or below one", () => {
  const stored = [row("original", "edited"), row("r-2", "present", 2)];
  expect(checkSourceEdit([], { revision: "r-1", revisionOrder: 1 })).toEqual({
    kind: "apply",
  });
  expect(
    checkSourceEdit(stored, {
      revision: "r-3",
      revisionOrder: 3,
      sentAt: SENT,
    }),
  ).toEqual({ kind: "apply" });
  // Its own current revision again (a replay or the edit's commit).
  expect(
    checkSourceEdit(stored, { revision: "r-2", revisionOrder: 2 }),
  ).toEqual({
    kind: "apply",
  });
  // A revision a commit listed before any report has no order and blocks nothing.
  expect(
    checkSourceEdit([...stored, row("r-9", "present")], {
      revision: "r-3",
      revisionOrder: 3,
    }),
  ).toEqual({ kind: "apply" });
  for (const edit of [
    { revision: "r-1", revisionOrder: 1 },
    { revision: "r-4", revisionOrder: 2 },
  ])
    expect(checkSourceEdit(stored, edit)).toEqual({
      kind: "rejected",
      code: "stale_revision",
    });
  expect(
    checkSourceEdit([row("original", "edited"), row("r-2", "edited", 2)], {
      revision: "r-2",
      revisionOrder: 2,
    }),
  ).toEqual({ kind: "rejected", code: "stale_revision" });
});

test("an edit that moves the message's sent time is a source_time_conflict", () => {
  expect(
    checkSourceEdit([row("original", "present")], {
      revision: "r-2",
      revisionOrder: 1,
      sentAt: "2026-10-01T00:02:00.000Z",
    }),
  ).toEqual({ kind: "rejected", code: "source_time_conflict" });
});

test("an edit report's receipt key names the edit, and its batch counts the invalidations", () => {
  const edit = {
    chatKey: "c".repeat(64),
    sourceMessageId: "m-1",
    revision: "r-2",
    revisionOrder: 1,
    digest: "d".repeat(64),
  };
  const plan = planSourceEdit(edit, 1000, "prefix-1");
  expect(planSourceEdit(edit, 2000, "prefix-2").receiptKey).toBe(
    plan.receiptKey,
  );
  for (const other of [
    { ...edit, revision: "r-3" },
    { ...edit, revisionOrder: 2 },
    { ...edit, digest: "e".repeat(64) },
  ])
    expect(planSourceEdit(other, 1000, "prefix-1").receiptKey).not.toBe(
      plan.receiptKey,
    );
  expect(plan.statements[0]!.sql).toContain("INSERT INTO processing_receipts");
  expect(plan.statements[1]!.sql).toContain("INSERT INTO source_messages");
  expect(plan.statements[plan.invalidationIndex]!.sql).toContain(
    "INSERT INTO memory_invalidations",
  );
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
