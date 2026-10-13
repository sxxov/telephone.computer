type JobRange = { fromWindow: number; throughWindow: number };

/**
 * Splits a run's windows, in order, into the index ranges of its `history`
 * jobs (target §4.4): a job ends after `maxWindows` windows, or before the
 * window that would take it past `maxMessages` (the token budget's stand-in).
 * A window larger than the budget is a job of its own; no window is dropped.
 */
export function planHistoryJobs(
  windows: readonly r<{ messageCount: number }>[],
  limits: r<{ maxWindows: number; maxMessages: number }>,
): JobRange[] {
  const ranges: JobRange[] = [];
  let start = 0;
  let messages = 0;
  for (const [index, window] of windows.entries()) {
    const count = index - start;
    if (
      count > 0 &&
      (count >= limits.maxWindows ||
        messages + window.messageCount > limits.maxMessages)
    ) {
      ranges.push({ fromWindow: start, throughWindow: index - 1 });
      start = index;
      messages = 0;
    }
    messages += window.messageCount;
  }
  if (windows.length > 0)
    ranges.push({ fromWindow: start, throughWindow: windows.length - 1 });
  return ranges;
}
