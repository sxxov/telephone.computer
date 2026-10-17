import type { Timers } from "../../../packages/client/messenger/src/timers";

/**
 * A clock and timers the test moves by hand: `advance` runs every timer that
 * comes due, in order, as the clock reaches it. Answers that wait on promises
 * need a turn of the event loop after it (`await Bun.sleep(0)`).
 */
export function fakeTimers(start = 3_600_000): Timers & {
  advance(ms: number): void;
  /** How many timers are still waiting. */
  pending(): number;
} {
  let now = start;
  let nextId = 0;
  const waiting = new Map<number, { at: number; run: () => void }>();
  return {
    now: () => now,
    after: (ms: number, run: () => void) => {
      const id = nextId++;
      waiting.set(id, { at: now + ms, run });
      return () => {
        waiting.delete(id);
      };
    },
    advance: (ms: number) => {
      const end = now + ms;
      for (;;) {
        const due = [...waiting.entries()]
          .filter(([, timer]) => timer.at <= end)
          .sort(([, a], [, b]) => a.at - b.at)[0];
        if (due === undefined) break;
        waiting.delete(due[0]);
        now = Math.max(now, due[1].at);
        due[1].run();
      }
      now = end;
    },
    pending: () => waiting.size,
  };
}
