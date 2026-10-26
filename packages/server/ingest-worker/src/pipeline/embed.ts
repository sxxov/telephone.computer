import type { Embedder } from "@server/common/llm/gateway";
import { encodeVector } from "@server/common/memory/vectors";
import { AppError } from "@server/common/platform/errors";
import type { PipelineStep } from "../pipeline";
import { addTaskUsage } from "./usage";
import { llmFailureCode } from "./llm-failure";

/**
 * Embeds every new memory through the gateway (one call; a window has at most
 * `MAX_COMMIT_MEMORIES`), so the commit indexes each memory in its own batch.
 * The call's usage joins the attempt's as it returns. A failed call fails the
 * job as `llm_unavailable` (`spend_limited` for OpenAI's spend limit), as extraction does, and its `fail` carries that
 * usage; the receipt makes a retry safe.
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
      state.usage = addTaskUsage(state.usage, "embed", model, embedded.usage);
      if (embedded.kind !== "ok")
        return {
          kind: "failed",
          code: llmFailureCode(embedded.kind),
          retryable: embedded.retryable,
        };
      state.results = {
        ...results,
        embeddings: {
          model,
          dims,
          vectors: embedded.value.map((vector) => encodeVector(vector)),
        },
      };
      return { kind: "ok" };
    },
  };
}
