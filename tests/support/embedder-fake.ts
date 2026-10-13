import { createLlmGateway, type Embedder } from "@server/common/llm/gateway";
import type { LlmTransport } from "@server/common/llm/openai";
import { EMBED_TASK, EMBEDDING_DIMS } from "@server/common/llm/tasks";
import { systemClock } from "@server/common/platform/clock";
import { createLogger } from "@server/common/platform/logger";
import { type } from "arktype";

const EmbeddingsRequest = type({
  model: "string",
  input: "string[]",
  dimensions: "number.integer > 0",
  encoding_format: "'float'",
});

/** A 32-bit FNV-1a hash of the text: the seed of its synthetic vector. */
function seedOf(text: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index++) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash;
}

/** The same text always gets the same vector: `dims` values in [-1, 1), never all zero. */
export function syntheticVector(text: string, dims: number): number[] {
  let state = seedOf(text) || 1;
  return Array.from({ length: dims }, () => {
    // xorshift32
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    state >>>= 0;
    return state / 0x80000000 - 1;
  });
}

/**
 * A fake OpenAI embeddings endpoint: answers each request with the texts'
 * synthetic vectors, after `onCall` has seen the request's texts. `onCall`
 * may throw to fail the request the way a dropped connection does.
 */
export function embeddingsTransport(
  onCall: (texts: readonly string[]) => void = () => undefined,
): LlmTransport {
  return async (request: Request) => {
    const body = EmbeddingsRequest.assert(await request.json());
    onCall(body.input);
    return new Response(
      JSON.stringify({
        object: "list",
        model: EMBED_TASK.model,
        data: body.input.map((text, index) => ({
          object: "embedding",
          index,
          embedding: syntheticVector(text, body.dimensions),
        })),
        usage: {
          prompt_tokens: body.input.length * 8,
          total_tokens: body.input.length * 8,
        },
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  };
}

/** The real gateway on the fake transport: the `Embedder` the API and workers take in tests. */
export function fakeEmbedder(
  dims: number = EMBEDDING_DIMS,
  onCall?: (texts: readonly string[]) => void,
  logger: r<ReturnType<typeof createLogger>> = createLogger({
    service: "test",
    strict: true,
    sink: () => undefined,
  }),
): Embedder {
  return createLlmGateway(
    "synthetic-openai-key",
    embeddingsTransport(onCall),
    systemClock,
    logger,
    { embeddingDims: dims },
  );
}
