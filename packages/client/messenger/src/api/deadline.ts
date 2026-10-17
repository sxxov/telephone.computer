import { systemTimers, type Timers } from "../timers";

export type Deadline = {
  signal: AbortSignal;
  /** How long the work waited if the deadline ended it; null while it has not. */
  expired(): number | null;
  /** Stops the timer and lets go of the outer signal once the work it bounded is over. */
  clear(): void;
};

/**
 * A signal that aborts after `ms`, or when `outer` aborts, whichever is first.
 * React Native's AbortSignal has neither `timeout` nor `any`, so a timer aborts
 * a controller (AP-13 names those platform pieces; this is the same pair where
 * the runtime lacks them). The app's one such helper: `timers` is the system's
 * unless a test moves time by hand.
 */
export function deadline(
  ms: number,
  options: r<{
    timers?: Timers | undefined;
    outer?: AbortSignal | undefined;
  }> = {},
): Deadline {
  const timers = options.timers ?? systemTimers;
  const outer = options.outer;
  const controller = new AbortController();
  const started = timers.now();
  let waitedMs: number | null = null;
  const cancelTimer = timers.after(ms, () => {
    waitedMs = timers.now() - started;
    controller.abort();
  });
  const abortWithOuter = () => controller.abort();
  if (outer?.aborted === true) controller.abort();
  else outer?.addEventListener("abort", abortWithOuter);
  return {
    signal: controller.signal,
    expired: () => waitedMs,
    clear: () => {
      cancelTimer();
      outer?.removeEventListener("abort", abortWithOuter);
    },
  };
}
