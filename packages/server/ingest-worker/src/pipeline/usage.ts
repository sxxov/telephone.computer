import type { CommitJob } from "@common/contracts/http/internal/commit";
import type { Usage } from "@server/common/llm/result";
import type { WindowState } from "../pipeline";

type UsageTotal = CommitJob["usage"][number];

/**
 * Adds one gateway call's usage to a window's total for `task`. Unknown
 * usage keeps the call's reserved cost and marks the total unknown, so the
 * ledger never undercounts a call the provider may have billed.
 */
export function addTaskUsage(
  totals: readonly r<UsageTotal>[],
  task: string,
  model: string,
  usage: r<Usage>,
): UsageTotal[] {
  const previous = totals.find((total) => total.task === task);
  const base: UsageTotal = previous ?? {
    task,
    model,
    usageKnown: true,
    inputTokens: 0,
    outputTokens: 0,
    reasoningTokens: 0,
    cachedTokens: 0,
    costMicros: 0,
    reservedCostMicros: 0,
  };
  const total: UsageTotal = usage.known
    ? {
        ...base,
        inputTokens: base.inputTokens + usage.inputTokens,
        outputTokens: base.outputTokens + usage.outputTokens,
        reasoningTokens: base.reasoningTokens + usage.reasoningTokens,
        cachedTokens: base.cachedTokens + usage.cachedTokens,
        costMicros: base.costMicros + usage.costMicros,
      }
    : {
        ...base,
        usageKnown: false,
        reservedCostMicros: base.reservedCostMicros + usage.reservedCostMicros,
      };
  return [...totals.filter((entry) => entry.task !== task), total];
}

/** The attempt's running usage totals: the earlier ones plus `window`'s, per task. */
export function runningTotals(
  prior: readonly r<UsageTotal>[],
  window: readonly r<UsageTotal>[],
): UsageTotal[] {
  const totals = new Map(prior.map((usage) => [usage.task, { ...usage }]));
  for (const usage of window) {
    const before = totals.get(usage.task);
    totals.set(
      usage.task,
      before === undefined
        ? { ...usage }
        : {
            ...usage,
            usageKnown: before.usageKnown && usage.usageKnown,
            inputTokens: before.inputTokens + usage.inputTokens,
            outputTokens: before.outputTokens + usage.outputTokens,
            reasoningTokens: before.reasoningTokens + usage.reasoningTokens,
            cachedTokens: before.cachedTokens + usage.cachedTokens,
            costMicros: before.costMicros + usage.costMicros,
            reservedCostMicros:
              before.reservedCostMicros + usage.reservedCostMicros,
          },
    );
  }
  return [...totals.values()];
}

/**
 * Everything the attempt has paid for so far, for its `fail`: the running
 * totals, plus the usage a window's results still hold when no commit sent
 * it. A commit stores its totals back, so a committed window adds nothing.
 */
export function attemptUsage(state: r<WindowState>): UsageTotal[] {
  return state.committed || state.results === undefined
    ? [...state.usage]
    : runningTotals(state.usage, state.results.usage);
}
