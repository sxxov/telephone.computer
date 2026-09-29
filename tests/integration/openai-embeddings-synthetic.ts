const MODEL = "text-embedding-3-small";
const DIMENSIONS = 1536;
const MAX_INPUT_BYTES = 256;
const MAX_REQUEST_BYTES = 4 * 1024;
const MAX_RESPONSE_BYTES = 512 * 1024;
const EMBEDDING_USD_PER_MILLION_TOKENS = 0.02;

export const SYNTHETIC_EMBEDDING_INPUTS = [
  { label: "q_en", text: "What time does the cafe open on Wednesday?" },
  { label: "q_zh", text: "这家咖啡馆周三几点开门？" },
  { label: "q_ms", text: "Pukul berapa kafe ini dibuka pada hari Rabu?" },
  { label: "fact_en", text: "The cafe opens at 14:00 on Wednesday." },
  { label: "fact_zh", text: "这家咖啡馆周三14:00开门。" },
  { label: "fact_ms", text: "Kafe ini dibuka pada pukul 14:00 hari Rabu." },
  { label: "wrong_fact", text: "The cafe closes at 14:00 on Wednesday." },
  { label: "unrelated", text: "The bus leaves at 14:00 on Wednesday." },
] as const;

export type ValidatedEmbeddingResponse = {
  model: typeof MODEL;
  vectors: readonly (readonly number[])[];
  promptTokens: number;
  totalTokens: number;
};

export type EmbeddingValidation =
  | { kind: "ready"; value: ValidatedEmbeddingResponse }
  | { kind: "invalid_response" };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function validateOpenAIEmbeddingResponse(
  value: re<unknown>,
): EmbeddingValidation {
  if (!isRecord(value) || value.object !== "list" || value.model !== MODEL) {
    return { kind: "invalid_response" };
  }
  if (!Array.isArray(value.data) || value.data.length !== 8) {
    return { kind: "invalid_response" };
  }

  const vectors: number[][] = Array.from({ length: 8 }, () => []);
  const seen = new Set<number>();
  for (const item of value.data) {
    if (!isRecord(item) || item.object !== "embedding") {
      return { kind: "invalid_response" };
    }
    const index = item.index;
    if (
      typeof index !== "number" ||
      !Number.isSafeInteger(index) ||
      index < 0 ||
      index > 7 ||
      seen.has(index) ||
      !Array.isArray(item.embedding) ||
      item.embedding.length !== DIMENSIONS
    ) {
      return { kind: "invalid_response" };
    }
    let normSquared = 0;
    const vector: number[] = [];
    for (const coordinate of item.embedding) {
      if (typeof coordinate !== "number" || !Number.isFinite(coordinate)) {
        return { kind: "invalid_response" };
      }
      vector.push(coordinate);
      normSquared += coordinate * coordinate;
    }
    if (!Number.isFinite(normSquared) || normSquared === 0) {
      return { kind: "invalid_response" };
    }
    vectors[index] = vector;
    seen.add(index);
  }

  if (!isRecord(value.usage)) return { kind: "invalid_response" };
  const promptTokens = value.usage.prompt_tokens;
  const totalTokens = value.usage.total_tokens;
  if (
    typeof promptTokens !== "number" ||
    !Number.isSafeInteger(promptTokens) ||
    promptTokens < 0 ||
    typeof totalTokens !== "number" ||
    !Number.isSafeInteger(totalTokens) ||
    totalTokens < promptTokens
  ) {
    return { kind: "invalid_response" };
  }

  return {
    kind: "ready",
    value: { model: MODEL, vectors, promptTokens, totalTokens },
  };
}

export type SimilarityScore = {
  query: string;
  candidate: string;
  score: number;
  relevant: boolean;
};

export function rankSyntheticEmbeddings(
  response: r<ValidatedEmbeddingResponse>,
): SimilarityScore[] {
  const queryIndices = [0, 1, 2];
  const candidates = [3, 4, 5, 6, 7];
  const relevantIndices = new Set([3, 4, 5]);
  const scores: SimilarityScore[] = [];
  for (const queryIndex of queryIndices) {
    const queryScores: SimilarityScore[] = [];
    for (const candidateIndex of candidates) {
      const left = response.vectors[queryIndex];
      const right = response.vectors[candidateIndex];
      const query = SYNTHETIC_EMBEDDING_INPUTS[queryIndex];
      const candidate = SYNTHETIC_EMBEDDING_INPUTS[candidateIndex];
      if (
        left === undefined ||
        right === undefined ||
        query === undefined ||
        candidate === undefined
      ) {
        throw new Error("invalid_embedding_ranking");
      }
      let dot = 0;
      let leftNorm = 0;
      let rightNorm = 0;
      for (let coordinate = 0; coordinate < DIMENSIONS; coordinate += 1) {
        const leftValue = left[coordinate];
        const rightValue = right[coordinate];
        if (leftValue === undefined || rightValue === undefined) {
          throw new Error("invalid_embedding_ranking");
        }
        dot += leftValue * rightValue;
        leftNorm += leftValue * leftValue;
        rightNorm += rightValue * rightValue;
      }
      const score = dot / Math.sqrt(leftNorm) / Math.sqrt(rightNorm);
      if (!Number.isFinite(score)) throw new Error("invalid_embedding_ranking");
      queryScores.push({
        query: query.label,
        candidate: candidate.label,
        score,
        relevant: relevantIndices.has(candidateIndex),
      });
    }
    queryScores.sort(
      (left: r<SimilarityScore>, right: r<SimilarityScore>) =>
        right.score - left.score ||
        left.candidate.localeCompare(right.candidate),
    );
    scores.push(...queryScores);
  }
  return scores;
}

function buildRequest(): { body: string; error: string | null } {
  const encoder = new TextEncoder();
  const inputs = SYNTHETIC_EMBEDDING_INPUTS.map(
    (item: r<(typeof SYNTHETIC_EMBEDDING_INPUTS)[number]>) => item.text,
  );
  if (
    inputs.some(
      (input: r<string>) => encoder.encode(input).byteLength > MAX_INPUT_BYTES,
    )
  ) {
    return { body: "", error: "request_too_large" };
  }
  const body = JSON.stringify({
    model: MODEL,
    dimensions: DIMENSIONS,
    encoding_format: "float",
    input: inputs,
  });
  if (encoder.encode(body).byteLength > MAX_REQUEST_BYTES) {
    return { body: "", error: "request_too_large" };
  }
  return { body, error: null };
}

async function readBoundedResponse(
  response: r<Response>,
): Promise<Uint8Array | null> {
  const reader = response.body?.getReader();
  if (reader === undefined) return null;
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  while (true) {
    const chunk = await reader.read();
    if (chunk.done) break;
    totalBytes += chunk.value.byteLength;
    if (totalBytes > MAX_RESPONSE_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(chunk.value);
  }
  const combined = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return combined;
}

async function runProbe(): Promise<void> {
  const apiKey = process.env.OPENAI_API_KEY;
  if (apiKey === undefined || apiKey.length === 0) {
    console.log(JSON.stringify({ kind: "missing_api_key" }));
    process.exitCode = 1;
    return;
  }
  const request = buildRequest();
  if (request.error !== null) {
    console.log(JSON.stringify({ kind: request.error }));
    process.exitCode = 1;
    return;
  }

  const startedAt = performance.now();
  let rawResponse: Response;
  try {
    rawResponse = await fetch("https://api.openai.com/v1/embeddings", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: request.body,
      signal: AbortSignal.timeout(20_000),
      redirect: "error",
    });
  } catch {
    console.log(JSON.stringify({ kind: "request_failed" }));
    process.exitCode = 1;
    return;
  }
  let bytes: Uint8Array | null;
  try {
    bytes = await readBoundedResponse(rawResponse);
  } catch {
    console.log(JSON.stringify({ kind: "response_read_failed" }));
    process.exitCode = 1;
    return;
  }
  const durationMs = Math.round(performance.now() - startedAt);
  if (!rawResponse.ok || bytes === null) {
    console.log(
      JSON.stringify({
        kind: "http_or_size_error",
        status: rawResponse.status,
        durationMs,
      }),
    );
    process.exitCode = 1;
    return;
  }

  let parsed: re<unknown>;
  try {
    parsed = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    console.log(JSON.stringify({ kind: "invalid_response", durationMs }));
    process.exitCode = 1;
    return;
  }
  const validation = validateOpenAIEmbeddingResponse(parsed);
  if (validation.kind !== "ready") {
    console.log(JSON.stringify({ kind: "invalid_response", durationMs }));
    process.exitCode = 1;
    return;
  }
  let scores: SimilarityScore[];
  try {
    scores = rankSyntheticEmbeddings(validation.value);
  } catch {
    console.log(JSON.stringify({ kind: "invalid_ranking", durationMs }));
    process.exitCode = 1;
    return;
  }
  const costUsd = Number(
    (
      (validation.value.promptTokens * EMBEDDING_USD_PER_MILLION_TOKENS) /
      1_000_000
    ).toFixed(8),
  );
  console.log(
    JSON.stringify({
      kind: "ready",
      model: validation.value.model,
      dimensions: DIMENSIONS,
      promptTokens: validation.value.promptTokens,
      totalTokens: validation.value.totalTokens,
      durationMs,
      estimatedUsd: costUsd,
      scores,
    }),
  );
}

if (import.meta.main) await runProbe();
