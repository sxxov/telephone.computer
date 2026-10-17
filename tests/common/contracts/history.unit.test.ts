import {
  ControlHistoryRunResult,
  HistoryRunParams,
  HistoryStatus,
  StartHistoryRun,
  StartHistoryRunResult,
} from "@common/contracts/http/history";
import {
  CheckpointJob,
  ClaimJobResult,
} from "@common/contracts/http/internal/jobs";
import {
  MAX_HISTORY_JOB_WINDOWS,
  MAX_HISTORY_RUN_WINDOWS,
} from "@common/contracts/limits";
import { parseResponse } from "@common/contracts/parse-response";
import { DeviceFrame, WorkerFrame } from "@common/contracts/ws/job-stream";
import { expect, test } from "bun:test";

const window = (fromSeq: number) => ({
  fromSeq,
  throughSeq: fromSeq + 9,
  messageCount: 10,
  digest: "a".repeat(64),
});
const run = { windows: [window(1), window(11)], discovered: 30, fetched: 20 };

test("a history run is content-free windows, oldest first without overlap, and device counts", () => {
  expect(StartHistoryRun.allows(run)).toBe(true);
  expect(
    StartHistoryRun.allows({
      ...run,
      windows: Array.from({ length: MAX_HISTORY_RUN_WINDOWS }, (_, index) =>
        window(1 + index * 10),
      ),
    }),
  ).toBe(true);
  for (const value of [
    { ...run, windows: [] },
    { ...run, windows: [window(11), window(1)] },
    { ...run, windows: [window(1), window(5)] },
    { ...run, windows: [{ ...window(1), messageCount: 11 }] },
    { ...run, windows: [{ ...window(1), text: "message content" }] },
    { ...run, fetched: 31 },
    { ...run, chatKey: "b".repeat(64) },
    {
      ...run,
      windows: Array.from({ length: MAX_HISTORY_RUN_WINDOWS + 1 }, (_, index) =>
        window(1 + index * 10),
      ),
    },
  ])
    expect(StartHistoryRun.allows(value)).toBe(false);
  expect(HistoryRunParams.allows({ runId: "run-1", action: "pause" })).toBe(
    true,
  );
  expect(HistoryRunParams.allows({ runId: "run-1", action: "restart" })).toBe(
    false,
  );
});

test("history answers parse with parseResponse and tolerate later kinds and fields", () => {
  const started = {
    kind: "created",
    runId: "run-1",
    jobs: [{ jobId: "job-1", fromWindow: 0, throughWindow: 63 }],
  };
  expect(
    parseResponse(StartHistoryRunResult, { ...started, later: 1 }),
  ).toMatchObject(started);
  expect(
    parseResponse(StartHistoryRunResult, { kind: "later_refusal" }),
  ).toEqual({
    kind: "unsupported",
  });
  // A Space with no gift or monthly messages left refuses the start until its period ends (C134).
  const refused = {
    kind: "quota_exhausted",
    resetsAt: "2026-11-01T00:00:00.000Z",
  };
  expect(parseResponse(StartHistoryRunResult, refused)).toEqual(
    refused as StartHistoryRunResult,
  );
  // A Space whose history is paused, by itself or by the member, refuses a start until its period ends (BP-04).
  for (const reason of ["auto", "manual"] as const) {
    const paused = {
      kind: "history_paused",
      reason,
      resetsAt: "2026-11-01T00:00:00.000Z",
    };
    expect(parseResponse(StartHistoryRunResult, paused)).toEqual(
      paused as StartHistoryRunResult,
    );
  }
  for (const invalid of [
    { kind: "history_paused", reason: "auto" },
    {
      kind: "history_paused",
      reason: "later",
      resetsAt: "2026-11-01T00:00:00.000Z",
    },
    { kind: "history_paused", reason: "auto", resetsAt: "soon" },
    {
      kind: "history_paused",
      reason: "auto",
      resetsAt: "2026-11-01T00:00:00.000Z",
      extra: 1,
    },
  ])
    expect(StartHistoryRunResult.allows(invalid)).toBe(false);
  const status = {
    kind: "history" as const,
    runs: [
      {
        runId: "run-1",
        state: "active" as const,
        windowsTotal: 2,
        windowsCommitted: 1,
        coverage: {
          discovered: 30,
          fetched: 20,
          processed: 10,
          failed: 0,
          unavailable: 0,
        },
        costMicros: 3,
        costKnown: true,
        nextJob: { jobId: "job-1", queuePosition: null },
      },
    ],
  };
  expect(parseResponse(HistoryStatus, status)).toEqual(status);
  expect(
    parseResponse(ControlHistoryRunResult, {
      kind: "run_ended",
      state: "done",
    }),
  ).toEqual({
    kind: "run_ended",
    state: "done",
  });
});

test("a history claim names its windows and checkpoint; the stream asks for one window at a time", () => {
  const windows = Array.from(
    { length: MAX_HISTORY_JOB_WINDOWS + 1 },
    (_, index) => ({
      index,
      ...window(1 + index * 10),
    }),
  );
  const claim = (history: unknown) => ({
    kind: "claimed",
    job: { id: "job-1", kind: "history", tenantId: "tenant-1", attempt: 1 },
    leaseGeneration: 1,
    leaseMs: 1000,
    deviceConnectTimeoutMs: 1000,
    history,
  });
  const history = {
    runId: "run-1",
    chatKey: "b".repeat(64),
    windows: windows.slice(0, MAX_HISTORY_JOB_WINDOWS),
    progress: {
      windowsTotal: 64,
      windowsCommitted: 3,
      messagesProcessed: 30,
      lastWindowRef: "2",
    },
  };
  expect(ClaimJobResult.allows(claim(history))).toBe(true);
  expect(ClaimJobResult.allows(claim({ ...history, windows }))).toBe(false);
  expect(
    CheckpointJob.allows({
      leaseGeneration: 1,
      progress: history.progress,
      unavailableWindow: 2,
    }),
  ).toBe(true);
  expect(
    WorkerFrame.allows({ kind: "next_window", windowIndex: 2, ...window(21) }),
  ).toBe(true);
  expect(
    WorkerFrame.allows({
      kind: "next_window",
      windowIndex: 2,
      ...window(21),
      text: "x",
    }),
  ).toBe(false);
  expect(DeviceFrame.allows({ kind: "window_unavailable" })).toBe(true);
  expect(
    DeviceFrame.allows({ kind: "window_unavailable", reason: "evicted" }),
  ).toBe(false);
});
