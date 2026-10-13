import { AppError } from "@server/common/platform/errors";
import { type } from "arktype";
import { reservedTokenCostMicros, tokenCostMicros } from "./costs";
import { dispatch, type DispatchState } from "./dispatch";
import { modelMatches, openAiRequest, readJson } from "./openai";
import { unknownUsage, type Outcome, type Usage } from "./result";
import type { CallOptions, GatewayContext } from "./structured";
import { EMBED_TASK } from "./tasks";

// Adapted from legacy/tests/integration/openai-embeddings-*.ts.

// Float JSON coordinates are at most about 24 characters each with separators.
const BYTES_PER_COORDINATE = 32;
const RESPONSE_OVERHEAD_BYTES = 64 * 1024;

const Count = type("number.integer >= 0").atMost(Number.MAX_SAFE_INTEGER);
const EmbeddingList = type({
  object: "'list'",
  model: "string",
  data: type({
    object: "'embedding'",
    index: Count,
    embedding: "number[]",
  }).array(),
  "usage?": "unknown",
});
const EmbeddingUsage = type({ prompt_tokens: Count, total_tokens: Count });

function validateInputs(texts: r<readonly string[]>) {
  if (
    texts.length === 0 ||
    texts.length > EMBED_TASK.maxInputs ||
    texts.some(
      (text: string) =>
        text.trim().length === 0 ||
        Buffer.byteLength(text, "utf8") > EMBED_TASK.maxInputBytes,
    )
  )
    throw new AppError("llm_invalid_embedding_input", {});
}

function vectorsOf(
  data: r<typeof EmbeddingList.infer.data>,
  count: number,
  dims: number,
): Float32Array[] | undefined {
  if (data.length !== count) return undefined;
  const vectors: (Float32Array | undefined)[] = Array.from({ length: count });
  for (const item of data) {
    if (
      item.index >= count ||
      vectors[item.index] !== undefined ||
      item.embedding.length !== dims
    )
      return undefined;
    let normSquared = 0;
    for (const coordinate of item.embedding) {
      if (!Number.isFinite(coordinate)) return undefined;
      normSquared += coordinate * coordinate;
    }
    if (!Number.isFinite(normSquared) || normSquared === 0) return undefined;
    vectors[item.index] = Float32Array.from(item.embedding);
  }
  return vectors as Float32Array[];
}

function usageOf(value: unknown, reservedCostMicros: number): r<Usage> {
  const usage = EmbeddingUsage(value);
  if (usage instanceof type.errors || usage.total_tokens < usage.prompt_tokens)
    return unknownUsage(reservedCostMicros);
  return {
    known: true,
    inputTokens: usage.prompt_tokens,
    outputTokens: 0,
    reasoningTokens: 0,
    cachedTokens: 0,
    costMicros: tokenCostMicros(EMBED_TASK.model, {
      inputTokens: usage.prompt_tokens,
      cachedTokens: 0,
      cacheWriteTokens: 0,
      outputTokens: 0,
      reasoningTokens: 0,
    }),
  };
}

async function readEmbeddings(
  response: Response,
  count: number,
  dims: number,
  reservedCostMicros: number,
): Promise<Outcome<Float32Array[]>> {
  const body = await readJson(
    response,
    RESPONSE_OVERHEAD_BYTES + count * dims * BYTES_PER_COORDINATE,
  );
  const unknown = unknownUsage(reservedCostMicros);
  if (body.kind !== "json")
    return {
      kind: "invalid_output",
      retryable: true,
      usage: unknown,
      code: body.kind,
    };
  const list = EmbeddingList(body.value);
  if (
    list instanceof type.errors ||
    !modelMatches(EMBED_TASK.model, list.model)
  )
    return {
      kind: "invalid_output",
      retryable: true,
      usage: unknown,
      code: "envelope",
    };
  const usage = usageOf(list.usage, reservedCostMicros);
  const vectors = vectorsOf(list.data, count, dims);
  return vectors === undefined
    ? { kind: "invalid_output", retryable: true, usage, code: "vectors" }
    : { kind: "ok", value: vectors, usage };
}

export async function runEmbed(
  context: r<GatewayContext>,
  texts: r<readonly string[]>,
  options: r<CallOptions>,
  state: wr<DispatchState>,
): Promise<Outcome<Float32Array[]>> {
  validateInputs(texts);
  const body = JSON.stringify({
    model: EMBED_TASK.model,
    input: texts,
    dimensions: context.embeddingDims,
    encoding_format: "float",
  });
  // A token is at least one byte, so the body length bounds the input tokens.
  const reserved = reservedTokenCostMicros(
    EMBED_TASK.model,
    Buffer.byteLength(body, "utf8"),
    0,
  );
  return dispatch(
    context.dispatch,
    {
      tenantId: options.tenantId,
      signal: options.signal,
      timeoutMs: EMBED_TASK.timeoutMs,
      reservedCostMicros: reserved,
      requestId: options.idempotencyKey,
      build: (signal: AbortSignal, clientRequestId: string) =>
        openAiRequest(
          new URL("embeddings", context.baseUrl),
          context.apiKey,
          clientRequestId,
          body,
          signal,
        ),
      read: (response: Response) =>
        readEmbeddings(response, texts.length, context.embeddingDims, reserved),
    },
    state,
  );
}
