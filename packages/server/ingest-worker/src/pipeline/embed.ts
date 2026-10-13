import type { Embedder } from "@server/common/llm/gateway";
import type { Usage } from "@server/common/llm/result";
import { encodeVector } from "@server/common/memory/vectors";
import { AppError } from "@server/common/platform/errors";
import type { PipelineStep } from "../pipeline";
import type { WindowResults } from "./commit";

type UsageTotal = WindowResults["usage"][number];

/** Adds one call's usage to the attempt's running total for the `embed` task. */
function addEmbedUsage(
  totals: r<WindowResults["usage"]>,
  model: string,
  usage: r<Usage>,
): WindowResults["usage"] {
  const previous = totals.find((total) => total.task === "embed");
  const base: UsageTotal = previous ?? {
    task: "embed",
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
        costMicros: base.costMicros + usage.costMicros,
      }
    : {
        ...base,
        usageKnown: false,
        reservedCostMicros: base.reservedCostMicros + usage.reservedCostMicros,
      };
  return [...totals.filter((entry) => entry.task !== "embed"), total];
}

/**
 * Embeds every new memory through the gateway (one call; a window has at most
 * `MAX_COMMIT_MEMORIES`), so the commit indexes each memory in its own batch.
 * A failed call fails the job as retryable; the receipt makes its retry safe.
 */
export function embedStep(embedder: r<Embedder>): PipelineStep {
  return {
    name: "embed",
    async run(state, signal) {
      const results = state.results;
      if (results === undefined || results.memories.length === 0)
        return { kind: "skipped" };
      const tenantId = state.job.job.tenantId;
      if (tenantId === null) throw new AppError("embed_without_tenant", {});
      const { model, dims } = embedder.embedding;
      const embedded = await embedder.embed(
        results.memories.map((memory) => memory.content),
        {
          tenantId,
          // Per window: a history job embeds each of its windows under one lease.
          idempotencyKey: `embed.${state.job.job.id}.${state.job.leaseGeneration}.${state.ref.fromSeq}`,
          signal,
        },
      );
      if (embedded.kind !== "ok") throw new AppError("embed_failed", {});
      state.results = {
        ...results,
        embeddings: {
          model,
          dims,
          vectors: embedded.value.map((vector) => encodeVector(vector)),
        },
        usage: addEmbedUsage(results.usage, model, embedded.usage),
      };
      return { kind: "ok" };
    },
  };
}
