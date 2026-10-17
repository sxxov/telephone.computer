import {
  EnqueueWindow,
  EnqueueWindowResult,
  WindowParams,
} from "@common/contracts/http/windows";
import { parseResponse } from "@common/contracts/parse-response";
import { expect, test } from "bun:test";

const window = {
  fromSeq: 10,
  throughSeq: 19,
  messageCount: 10,
  digest: "a".repeat(64),
};

test("a window descriptor is content-free, ordered and no larger than its sequence range", () => {
  expect(WindowParams.allows({ chatKey: "b".repeat(64) })).toBe(true);
  expect(WindowParams.allows({ chatKey: "alias" })).toBe(false);
  for (const value of [
    window,
    { ...window, messageCount: 1 },
    { ...window, fromSeq: 19, messageCount: 1 },
  ])
    expect(EnqueueWindow.allows(value)).toBe(true);
  for (const value of [
    { ...window, throughSeq: 9 },
    { ...window, messageCount: 11 },
    { ...window, fromSeq: -1 },
    { ...window, digest: "A".repeat(64) },
    { ...window, text: "message content" },
    { ...window, chatKey: "b".repeat(64) },
  ])
    expect(EnqueueWindow.allows(value)).toBe(false);
});

test("enqueue answers parse with parseResponse and tolerate later kinds", () => {
  for (const value of [
    { kind: "enqueued", jobId: "job-1" },
    { kind: "existing", jobId: "job-1" },
    { kind: "upload_lock_required" },
    { kind: "not_entitled" },
    { kind: "quota_exhausted", resetsAt: "2026-11-01T00:00:00.000Z" },
    { kind: "capacity_exhausted" },
  ])
    expect(parseResponse(EnqueueWindowResult, value)).toEqual(
      value as EnqueueWindowResult,
    );
  // The refusal says when the period ends, as a date, and nothing else.
  for (const bad of [
    { kind: "quota_exhausted" },
    { kind: "quota_exhausted", resetsAt: "next month" },
    { kind: "quota_exhausted", resetsAt: "2026-11-01T00:00:00.000Z", left: 0 },
  ])
    expect(EnqueueWindowResult.allows(bad)).toBe(false);
  expect(parseResponse(EnqueueWindowResult, { kind: "later_kind" })).toEqual({
    kind: "unsupported",
  });
  expect(EnqueueWindowResult.allows({ kind: "enqueued" })).toBe(false);
});
