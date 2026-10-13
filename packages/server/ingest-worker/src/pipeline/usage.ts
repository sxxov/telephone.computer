import type { CommitJob } from "@common/contracts/http/internal/commit";
import type { Usage } from "@server/common/llm/result";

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
