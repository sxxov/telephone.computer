import { expect } from "bun:test";
import type {
  HistoryScenarioInput,
  Report,
  runHistoryScenario,
} from "./history-scenario";

type Result = Awaited<ReturnType<typeof runHistoryScenario>>;

/**
 * Each attempt's extracted window indices, per job, in attempt order; only
 * attempts that extracted something (a claim can lose its lease first).
 */
function attempts(result: r<Result>) {
  const index = new Map<string, number>();
  for (const chat of result.chats)
    for (const [position, window] of chat.windows.entries())
      index.set(window.digest, position);
  const jobs = new Map<string, Map<number, number[]>>();
  for (const report of result.reports as readonly r<Report>[]) {
    if (report.event !== "extract") continue;
    const byAttempt = jobs.get(report.jobId) ?? new Map<number, number[]>();
    jobs.set(report.jobId, byAttempt);
    const windows = byAttempt.get(report.attempt) ?? [];
    byAttempt.set(report.attempt, windows);
    windows.push(index.get(report.window!)!);
  }
  return [...jobs.values()].map((byAttempt) =>
    [...byAttempt.entries()]
      .sort(([a], [b]) => a - b)
      .map(([, windows]) => windows),
  );
}

/**
 * Every window committed exactly once, every run done, and every retry after
 * a kill resumed at the window in flight or the one after it, never earlier.
 */
export function checkHistoryScenario(
  result: r<Result>,
  input: r<HistoryScenarioInput>,
) {
  expect(result.receipts).toEqual(result.expectedReceipts);
  expect(result.memoryBatches.every((batches) => batches === 1)).toBe(true);
  const perChat = Math.ceil(input.messagesPerChat / input.messagesPerWindow);
  expect(result.runs).toHaveLength(input.tenants * input.chatsPerTenant);
  for (const run of result.runs)
    expect(run).toEqual({
      state: "done",
      windows_total: perChat,
      windows_committed: perChat,
      processed_messages: perChat * input.messagesPerWindow,
    });
  expect(result.jobs.every((job) => job.state === "succeeded")).toBe(true);
  expect(
    result.reports.filter((report) => report.event === "worker_kill").length,
  ).toBeGreaterThan(0);
  let resumed = 0;
  for (const job of attempts(result))
    for (const [position, windows] of job.entries()) {
      // Within an attempt the windows go in order, one at a time.
      expect(windows).toEqual(windows.map((_, offset) => windows[0]! + offset));
      if (position === 0) continue;
      const last = job[position - 1]!.at(-1)!;
      expect(windows[0]).toBeGreaterThanOrEqual(last);
      expect(windows[0]).toBeLessThanOrEqual(last + 1);
      resumed += 1;
    }
  expect(resumed).toBeGreaterThan(0);
}
