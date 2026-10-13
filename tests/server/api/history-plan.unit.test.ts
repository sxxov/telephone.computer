import { planHistoryJobs } from "@server/api/routes/history-plan";
import { expect, test } from "bun:test";

const windows = (...counts: readonly number[]) =>
  counts.map((messageCount) => ({ messageCount }));

test("a run's windows split into consecutive jobs of at most 64 windows or the message budget, none dropped", () => {
  const limits = { maxWindows: 64, maxMessages: 4_000 };
  expect(
    planHistoryJobs(windows(...Array<number>(130).fill(10)), limits),
  ).toEqual([
    { fromWindow: 0, throughWindow: 63 },
    { fromWindow: 64, throughWindow: 127 },
    { fromWindow: 128, throughWindow: 129 },
  ]);
  expect(
    planHistoryJobs(windows(10, 10, 10, 50, 0, 5), {
      maxWindows: 64,
      maxMessages: 25,
    }),
  ).toEqual([
    { fromWindow: 0, throughWindow: 1 },
    { fromWindow: 2, throughWindow: 2 },
    { fromWindow: 3, throughWindow: 3 },
    { fromWindow: 4, throughWindow: 5 },
  ]);
  expect(
    planHistoryJobs(windows(3, 3, 3), { maxWindows: 2, maxMessages: 100 }),
  ).toEqual([
    { fromWindow: 0, throughWindow: 1 },
    { fromWindow: 2, throughWindow: 2 },
  ]);
  expect(planHistoryJobs([], limits)).toEqual([]);
});
