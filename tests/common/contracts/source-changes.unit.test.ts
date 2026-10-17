import {
  RequestSourceChange,
  RequestSourceChangeResult,
  SourceChangeParams,
} from "@common/contracts/http/source-changes";
import { parseResponse } from "@common/contracts/parse-response";
import { expect, test } from "bun:test";

const window = { fromSeq: 201, throughSeq: 501, messageCount: 101 };
const edit = {
  sourceMessageId: "message-250",
  kind: "edit",
  revision: "rev-1",
  revisionOrder: 1,
  digest: "a".repeat(64),
  window,
};
const remove = {
  sourceMessageId: "message-450",
  kind: "delete_message",
  revision: "original",
  digest: "b".repeat(64),
};

test("a source change is content-free: an edit names its window, a delete names none", () => {
  expect(SourceChangeParams.allows({ chatKey: "c".repeat(64) })).toBe(true);
  for (const value of [
    edit,
    remove,
    { ...remove, kind: "delete_part" },
    { ...edit, window: { ...window, messageCount: 1 } },
  ])
    expect(RequestSourceChange.allows(value)).toBe(true);
  for (const value of [
    // An edit is a new revision, streamed as a window.
    { ...edit, revision: "original" },
    { ...edit, window: undefined },
    { ...edit, revisionOrder: undefined },
    { ...edit, revisionOrder: 0 },
    { ...remove, revisionOrder: 1 },
    { ...remove, window },
    { ...edit, window: { ...window, throughSeq: 200 } },
    { ...edit, window: { ...window, messageCount: 302 } },
    { ...edit, digest: "A".repeat(64) },
    { ...edit, kind: "upsert" },
    { ...remove, text: "message content" },
    { ...remove, sourceMessageId: "" },
  ])
    expect(RequestSourceChange.allows(value)).toBe(false);
});

test("source change answers parse with parseResponse and tolerate later kinds", () => {
  for (const value of [
    { kind: "enqueued", jobId: "job-1" },
    { kind: "existing", jobId: "job-1" },
    { kind: "upload_lock_required" },
    { kind: "recorded" },
    { kind: "rejected", code: "stale_revision" },
    { kind: "rejected", code: "parent_deleted" },
    { kind: "tenant_unavailable" },
    { kind: "quota_exhausted", resetsAt: "2026-11-01T00:00:00.000Z" },
    { kind: "capacity_exhausted" },
    { kind: "device_registration_required" },
  ])
    expect(parseResponse(RequestSourceChangeResult, value)).toEqual(
      value as RequestSourceChangeResult,
    );
  expect(
    parseResponse(RequestSourceChangeResult, { kind: "later_kind" }),
  ).toEqual({ kind: "unsupported" });
});
