import type { Embedder } from "@server/common/llm/gateway";
import { encodeVector } from "@server/common/memory/vectors";
import { AppError } from "@server/common/platform/errors";
import type { PipelineStep } from "../pipeline";
import { addTaskUsage } from "./usage";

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
        usage: addTaskUsage(results.usage, "embed", model, embedded.usage),
      };
      return { kind: "ok" };
    },
  };
}
