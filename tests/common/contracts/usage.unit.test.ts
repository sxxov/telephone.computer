import {
  HistoryControlParams,
  HistoryControlResult,
  ReadSpaceUsageResult,
} from "@common/contracts/http/usage";
import { parseResponse } from "@common/contracts/parse-response";
import { expect, test } from "bun:test";

// A Space's usage and the controls on its history (BP-04, C134): content-free counts, strict on both sides.

const usage = {
  kind: "usage" as const,
  resetsAt: "2026-11-01T00:00:00.000Z",
  quota: 50_000,
  quotaLeft: 40_000,
  liveUsed: 1_000,
  historyUsed: 9_000,
  giftTotal: 10_000,
  giftLeft: 1_000,
  historyLimit: 25_000,
  continued: false,
  canContinue: true,
  historyState: "running" as const,
};

test("the usage read is counts, the period's end, the member's right to continue and where history stands", () => {
  for (const historyState of [
    "running",
    "auto_paused",
    "manual_paused",
    "exhausted",
  ] as const)
    expect(ReadSpaceUsageResult.allows({ ...usage, historyState })).toBe(true);
  expect(ReadSpaceUsageResult.allows({ kind: "not_authorized" })).toBe(true);
  expect(ReadSpaceUsageResult.allows({ kind: "unauthenticated" })).toBe(true);
  for (const invalid of [
    { ...usage, historyState: "paused" },
    { ...usage, quota: -1 },
    { ...usage, quotaLeft: 1.5 },
    { ...usage, resetsAt: "soon" },
    { ...usage, continued: "yes" },
    { ...usage, extra: 1 },
    { ...usage, kind: "usage", canContinue: undefined },
  ])
    expect(ReadSpaceUsageResult.allows(invalid)).toBe(false);
  // A newer server's answer is read as unsupported, never as a usage.
  expect(parseResponse(ReadSpaceUsageResult, { kind: "later" })).toEqual({
    kind: "unsupported",
  });
});

test("a control is continue, pause or resume of one Space, and answers the Space's usage after it", () => {
  const params = { groupId: "group-1" };
  for (const action of ["continue", "pause", "resume"])
    expect(HistoryControlParams.allows({ ...params, action })).toBe(true);
  for (const invalid of [
    { ...params, action: "cancel" },
    { ...params, action: "" },
    { action: "pause" },
    { ...params, action: "pause", extra: 1 },
  ])
    expect(HistoryControlParams.allows(invalid)).toBe(false);
  expect(HistoryControlResult.allows(usage)).toBe(true);
  expect(HistoryControlResult.allows({ kind: "not_authorized" })).toBe(true);
  expect(HistoryControlResult.allows({ kind: "updated" })).toBe(false);
});
