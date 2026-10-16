import type { createLlmGateway } from "@server/common/llm/gateway";
import type { LlmResult } from "@server/common/llm/result";

// Memory search for a recall case (P3-18): which of a pool of memories a later message finds. It embeds the
// message and every memory's text with the embedding model and ranks by cosine similarity, which is what the
// vector search ranks by, so the case measures the model's embeddings and not the index's approximation.

type Embedder = Pick<ReturnType<typeof createLlmGateway>, "embed">;
type EmbedCall = {
  tenantId: string;
  idempotencyKey: string;
  signal: AbortSignal;
};
type Search = r<{
  memories: readonly string[];
  remembered: number;
  k: number;
}>;

export type Retrieval =
  | {
      kind: "ok";
      /** The `k` best matches, best first, as the call quotes them. */
      memories: string[];
      /** Whether the remembered memory is among them. */
      found: boolean;
      usage: r<LlmResult<unknown>["usage"]>;
    }
  | { kind: "failed"; code: string; usage: r<LlmResult<unknown>["usage"]> };

const ENTITIES: Readonly<Record<string, string>> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
};

/** The text inside a quoted memory element, with its escapes undone. */
function memoryText(rendered: string): string {
  const inner = />(.*)<\/memory>$/su.exec(rendered)?.[1] ?? rendered;
  return inner.replace(/&(?:amp|lt|gt|quot);/gu, (entity) => ENTITIES[entity]!);
}

function cosine(left: r<Float32Array>, right: r<Float32Array>): number {
  let dot = 0;
  let leftNorm = 0;
  let rightNorm = 0;
  for (const [index, value] of left.entries()) {
    const other = right[index]!;
    dot += value * other;
    leftNorm += value * value;
    rightNorm += other * other;
  }
  return dot / Math.sqrt(leftNorm * rightNorm);
}

/** Searches the pool for the target message; the best `k` are what a suggestion call would be shown. */
export async function searchPool(
  embedder: r<Embedder>,
  search: Search,
  target: string,
  call: r<EmbedCall>,
): Promise<Retrieval> {
  const embedded = await embedder.embed(
    [target, ...search.memories.map(memoryText)],
    call,
  );
  if (embedded.kind !== "ok")
    return { kind: "failed", code: embedded.kind, usage: embedded.usage };
  const [query, ...vectors] = embedded.value;
  const ranked = search.memories
    .map((memory: string, index: number) => ({
      memory,
      index,
      score: cosine(query!, vectors[index]!),
    }))
    .sort(
      (left: r<{ score: number; index: number }>, right) =>
        right.score - left.score || left.index - right.index,
    )
    .slice(0, search.k);
  return {
    kind: "ok",
    memories: ranked.map((item: r<{ memory: string }>) => item.memory),
    found: ranked.some(
      (item: r<{ index: number }>) => item.index === search.remembered,
    ),
    usage: embedded.usage,
  };
}
