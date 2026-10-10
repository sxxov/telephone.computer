import { expect, test } from "bun:test";

import {
  rankSyntheticEmbeddings,
  validateOpenAIEmbeddingResponse,
  type ValidatedEmbeddingResponse,
} from "./openai-embeddings-synthetic.js";

function validResponse(): Record<string, unknown> {
  return {
    object: "list",
    model: "text-embedding-3-small",
    data: Array.from({ length: 8 }, (_, index) => ({
      object: "embedding",
      index,
      embedding: Array.from({ length: 1536 }, (_, coordinate) =>
        coordinate === index ? 1 : 0,
      ),
    })),
    usage: { prompt_tokens: 24, total_tokens: 24 },
  };
}

test("validates shuffled embeddings and restores index order", () => {
  const response = validResponse();
  const data = response.data;
  if (!Array.isArray(data)) throw new Error("fixture data missing");
  response.data = [...data].reverse();
  const result = validateOpenAIEmbeddingResponse(response);
  expect(result.kind).toBe("ready");
  if (result.kind !== "ready") return;
  expect(result.value.vectors[0]?.[0]).toBe(1);
  expect(result.value.vectors[7]?.[7]).toBe(1);
});

test("rejects duplicate and out-of-range indexes", () => {
  const duplicate = validResponse();
  const duplicateData = duplicate.data;
  if (!Array.isArray(duplicateData)) throw new Error("fixture data missing");
  const duplicatedItem = duplicateData[1];
  if (typeof duplicatedItem !== "object" || duplicatedItem === null) {
    throw new Error("fixture item missing");
  }
  duplicateData[1] = { ...duplicatedItem, index: 0 };
  expect(validateOpenAIEmbeddingResponse(duplicate).kind).toBe(
    "invalid_response",
  );

  const outOfRange = validResponse();
  const outOfRangeData = outOfRange.data;
  if (!Array.isArray(outOfRangeData)) throw new Error("fixture data missing");
  const firstItem = outOfRangeData[0];
  if (typeof firstItem !== "object" || firstItem === null) {
    throw new Error("fixture item missing");
  }
  outOfRangeData[0] = { ...firstItem, index: 8 };
  expect(validateOpenAIEmbeddingResponse(outOfRange).kind).toBe(
    "invalid_response",
  );
});

test("rejects wrong model, dimensions, and missing usage", () => {
  expect(
    validateOpenAIEmbeddingResponse({
      ...validResponse(),
      model: "other-model",
    }).kind,
  ).toBe("invalid_response");

  const wrongDimensions = validResponse();
  const dimensionData = wrongDimensions.data;
  if (!Array.isArray(dimensionData)) throw new Error("fixture data missing");
  const firstItem = dimensionData[0];
  if (typeof firstItem !== "object" || firstItem === null) {
    throw new Error("fixture item missing");
  }
  dimensionData[0] = {
    ...firstItem,
    embedding: Array.from({ length: 1535 }, () => 0),
  };
  expect(validateOpenAIEmbeddingResponse(wrongDimensions).kind).toBe(
    "invalid_response",
  );
  const noUsage = validResponse();
  delete noUsage.usage;
  expect(validateOpenAIEmbeddingResponse(noUsage).kind).toBe(
    "invalid_response",
  );
});

test("rejects non-finite coordinates and zero vectors", () => {
  for (const invalidCoordinate of [Number.NaN, Number.POSITIVE_INFINITY]) {
    const response = validResponse();
    const data = response.data;
    if (!Array.isArray(data)) throw new Error("fixture data missing");
    const item = data[0];
    if (typeof item !== "object" || item === null) {
      throw new Error("fixture item missing");
    }
    data[0] = {
      ...item,
      embedding: [invalidCoordinate, ...Array.from({ length: 1535 }, () => 0)],
    };
    expect(validateOpenAIEmbeddingResponse(response).kind).toBe(
      "invalid_response",
    );
  }

  const zeroVector = validResponse();
  const zeroData = zeroVector.data;
  if (!Array.isArray(zeroData)) throw new Error("fixture data missing");
  const item = zeroData[0];
  if (typeof item !== "object" || item === null) {
    throw new Error("fixture item missing");
  }
  zeroData[0] = { ...item, embedding: Array.from({ length: 1536 }, () => 0) };
  expect(validateOpenAIEmbeddingResponse(zeroVector).kind).toBe(
    "invalid_response",
  );
});

test("ranks deterministic synthetic vectors and marks distractors", () => {
  const result = validateOpenAIEmbeddingResponse(validResponse());
  expect(result.kind).toBe("ready");
  if (result.kind !== "ready") return;
  const vectors: number[][] = Array.from({ length: 8 }, () =>
    Array.from({ length: 1536 }, () => 0),
  );
  for (const queryIndex of [0, 1, 2]) {
    vectors[queryIndex]![queryIndex] = 1;
    vectors[queryIndex]![3 + queryIndex] = 0.8;
    vectors[queryIndex]![6] = 0.1;
    vectors[queryIndex]![7] = 0.05;
  }
  vectors[3]![0] = 1;
  vectors[4]![1] = 1;
  vectors[5]![2] = 1;
  vectors[6]![0] = 0.1;
  vectors[6]![4] = 1;
  vectors[7]![0] = 0.05;
  vectors[7]![5] = 1;
  const synthetic: ValidatedEmbeddingResponse = {
    ...result.value,
    vectors,
  };
  const scores = rankSyntheticEmbeddings(synthetic);
  expect(scores[0]?.candidate).toBe("fact_en");
  expect(rankSyntheticEmbeddings(synthetic)).toEqual(scores);
  expect(scores).toHaveLength(15);
  expect(
    scores.find(
      (score: r<(typeof scores)[number]>) =>
        score.query === "q_en" && score.candidate === "fact_en",
    )?.score,
  ).toBeGreaterThan(
    scores.find(
      (score: r<(typeof scores)[number]>) =>
        score.query === "q_en" && score.candidate === "wrong_fact",
    )?.score ?? 0,
  );
  expect(
    scores.filter((score: r<(typeof scores)[number]>) => score.relevant),
  ).toHaveLength(9);
  expect(
    scores.filter((score: r<(typeof scores)[number]>) => !score.relevant),
  ).toHaveLength(6);
});

test("ranks finite tiny vectors without underflowing the cosine denominator", () => {
  const result = validateOpenAIEmbeddingResponse(validResponse());
  expect(result.kind).toBe("ready");
  if (result.kind !== "ready") return;
  const vectors = result.value.vectors.map((vector: r<readonly number[]>) =>
    vector.map((coordinate: r<number>) => coordinate * 1e-160),
  );
  const scores = rankSyntheticEmbeddings({ ...result.value, vectors });
  expect(scores).toHaveLength(15);
  expect(
    scores.every((score: r<(typeof scores)[number]>) =>
      Number.isFinite(score.score),
    ),
  ).toBe(true);
});
