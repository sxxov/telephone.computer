import { expect, test } from "bun:test";
import type { SyncStatusChange } from "@common/contracts/native/sync";
import {
  RefreshThrottle,
  isAbout,
} from "../../../packages/client/messenger/src/features/suggestions/refresh";
import {
  StuckReporter,
  stuckContext,
  type StuckReport,
} from "../../../packages/client/messenger/src/stuck";
import { Watchdog } from "../../../packages/client/messenger/src/timers";
import { WaitBudget } from "../../../packages/client/messenger/src/wait-budget";
import { fakeTimers } from "./timers.support";

// The pieces every first-run wait is built from (C131): a budget per wait,
// one timer at a time, hints turned into bounded reads, and a stuck report
// that carries a step, a reason code and a duration.

type Late = { phase: string; epoch: number; waitedMs: number };

function budgetOn(timers: ReturnType<typeof fakeTimers>) {
  const late: Late[] = [];
  const budget = new WaitBudget<"read" | "prepare">(
    timers,
    { read: 20_000, prepare: 90_000 },
    (phase, epoch, waitedMs) => late.push({ phase, epoch, waitedMs }),
  );
  return { budget, late };
}

test("a wait is late once its own budget passes, and says so once", () => {
  const timers = fakeTimers();
  const { budget, late } = budgetOn(timers);
  budget.track("read");
  timers.advance(19_999);
  expect(late).toEqual([]);
  timers.advance(1);
  expect(late).toEqual([{ phase: "read", epoch: 0, waitedMs: 20_000 }]);
  timers.advance(200_000);
  expect(late).toHaveLength(1);
  expect(timers.pending()).toBe(0);
});

test("the same wait keeps its clock; another phase, a retry or no wait starts or stops it", () => {
  const timers = fakeTimers();
  const { budget, late } = budgetOn(timers);
  budget.track("read");
  timers.advance(15_000);
  // Seen again on a later render: the clock keeps running.
  budget.track("read");
  timers.advance(5_000);
  expect(late).toEqual([{ phase: "read", epoch: 0, waitedMs: 20_000 }]);
  // The read ended and a job is prepared: that is a new wait with its own budget.
  budget.track("prepare");
  timers.advance(89_999);
  expect(late).toHaveLength(1);
  timers.advance(1);
  expect(late.at(-1)).toEqual({ phase: "prepare", epoch: 0, waitedMs: 90_000 });
  // A retry starts the same wait over.
  budget.track("prepare", 1);
  timers.advance(90_000);
  expect(late.at(-1)).toEqual({ phase: "prepare", epoch: 1, waitedMs: 90_000 });
  // Nothing to wait for stops the clock before it rings.
  budget.track("read", 2);
  timers.advance(10_000);
  budget.track(null, 2);
  timers.advance(100_000);
  expect(late).toHaveLength(3);
  expect(timers.pending()).toBe(0);
  budget.track("read", 3);
  budget.stop();
  expect(timers.pending()).toBe(0);
});

test("a watchdog holds one timer: arming again replaces it, and disarming stops it", () => {
  const timers = fakeTimers();
  const watchdog = new Watchdog(timers);
  const fired: string[] = [];
  watchdog.arm(1_000, () => fired.push("first"));
  timers.advance(500);
  watchdog.arm(1_000, () => fired.push("second"));
  timers.advance(999);
  expect(fired).toEqual([]);
  timers.advance(1);
  expect(fired).toEqual(["second"]);
  watchdog.arm(1_000, () => fired.push("third"));
  watchdog.disarm();
  timers.advance(5_000);
  expect(fired).toEqual(["second"]);
  expect(timers.pending()).toBe(0);
});

test("sync hints become reads: the first at once, the rest at most once per interval, the last one never lost", () => {
  const timers = fakeTimers();
  let reads = 0;
  const refresh = new RefreshThrottle(timers, 5_000, () => reads++);
  refresh.hint();
  expect(reads).toBe(1);
  // A burst inside the interval is one read, when the interval ends.
  timers.advance(1_000);
  for (let hint = 0; hint < 20; hint++) refresh.hint();
  expect(reads).toBe(1);
  timers.advance(3_999);
  expect(reads).toBe(1);
  timers.advance(1);
  expect(reads).toBe(2);
  // Quiet for longer than the interval: the next hint reads at once.
  timers.advance(10_000);
  refresh.hint();
  expect(reads).toBe(3);
  // A screen that goes away cancels the read it was waiting to make.
  timers.advance(100);
  refresh.hint();
  refresh.stop();
  timers.advance(60_000);
  expect(reads).toBe(3);
  expect(timers.pending()).toBe(0);
});

test("a hint is about a message's connection only when the network, connection and generation all match", () => {
  const connection = {
    network: "whatsapp",
    connectionId: "connection-a",
    generation: "generation-a",
  } as const;
  const change = (rest: object) =>
    ({ ...connection, ...rest }) as SyncStatusChange;
  expect(isAbout(change({}), connection)).toBe(true);
  expect(isAbout(change({ network: "instagram" }), connection)).toBe(false);
  expect(isAbout(change({ connectionId: "connection-b" }), connection)).toBe(
    false,
  );
  expect(isAbout(change({ generation: "generation-b" }), connection)).toBe(
    false,
  );
});

test("a stuck report keeps a step, a reason code and a duration, and the same stall is sent once a minute", () => {
  const timers = fakeTimers();
  const sent: StuckReport[] = [];
  const reporter = new StuckReporter(timers.now, 60_000, (report) =>
    sent.push({ ...report }),
  );
  const stall = (step: StuckReport["step"]): StuckReport => ({
    step,
    code: "no_answer",
    durationMs: 20_000,
  });
  reporter.report(stall("suggestions_read"));
  reporter.report(stall("suggestions_read"));
  reporter.report(stall("chats_read"));
  expect(sent.map((report) => report.step)).toEqual([
    "suggestions_read",
    "chats_read",
  ]);
  timers.advance(60_000);
  reporter.report(stall("suggestions_read"));
  expect(sent).toHaveLength(3);
  expect(
    stuckContext({ step: "sign_in", code: "timeout", durationMs: 30_000.4 }),
  ).toEqual({
    step: "sign_in",
    code: "timeout",
    duration_ms: 30_000,
  });
});
