import { EMBEDDING_DIMS } from "@server/common/llm/tasks";
import { AppError } from "@server/common/platform/errors";
import { expect, test } from "bun:test";
import {
  callOptions,
  createLlmHarness,
  json,
  textOutput,
} from "../../../support/llm-fake";

function vector(seed: number): number[] {
  return Array.from(
    { length: EMBEDDING_DIMS },
    (_: unknown, index: number) => ((index % 7) + seed) / 100,
  );
}

function embeddings(
  count: number,
  extra: Record<string, unknown> = {},
  dims = EMBEDDING_DIMS,
) {
  return {
    object: "list",
    model: "text-embedding-3-small",
    data: Array.from({ length: count }, (_: unknown, index: number) => ({
      object: "embedding",
      // Out of order on purpose: the index field orders the vectors.
      index: count - 1 - index,
      embedding: vector(count - 1 - index).slice(0, dims),
    })),
    usage: { prompt_tokens: 12, total_tokens: 12 },
    ...extra,
  };
}

test("embed sends the 512-dimension request and orders vectors by index", async () => {
  const harness = createLlmHarness([() => json(embeddings(2))]);
  const result = await harness.gateway.embed(
    ["The cafe opens at 14:00.", "这家咖啡馆14:00开门。"],
    callOptions(),
  );
  expect(result.kind).toBe("ok");
  if (result.kind !== "ok") throw new Error("embed failed");
  expect(result.value).toHaveLength(2);
  expect(result.value[0]).toBeInstanceOf(Float32Array);
  expect(result.value[0]).toEqual(Float32Array.from(vector(0)));
  expect(result.value[1]).toEqual(Float32Array.from(vector(1)));
  // 12 tokens at 0.02 USD per million round up to one micro-dollar.
  expect(result.usage).toEqual({
    known: true,
    inputTokens: 12,
    outputTokens: 0,
    reasoningTokens: 0,
    cachedTokens: 0,
    costMicros: 1,
  });
  const request = harness.requests[0]!;
  expect(request.url).toBe("https://api.openai.com/v1/embeddings");
  expect(await request.json()).toEqual({
    model: "text-embedding-3-small",
    input: ["The cafe opens at 14:00.", "这家咖啡馆14:00开门。"],
    dimensions: 512,
    encoding_format: "float",
  });
  expect(harness.logs()).toContainEqual(
    expect.objectContaining({ task: "embed", kind: "ok", tokensIn: 12 }),
  );
});

test("malformed embeddings are invalid output and unknown usage keeps the reserved cost", async () => {
  for (const body of [
    embeddings(1),
    embeddings(2, {}, 511),
    embeddings(2, { model: "text-embedding-3-large" }),
    { ...embeddings(2), data: [embeddings(2).data[0], embeddings(2).data[0]] },
  ]) {
    const harness = createLlmHarness([() => json(body)]);
    expect(
      await harness.gateway.embed(["a", "b"], callOptions()),
    ).toMatchObject({ kind: "invalid_output" });
  }
  const harness = createLlmHarness([
    () => json(embeddings(2, { usage: undefined })),
  ]);
  const result = await harness.gateway.embed(["a", "b"], callOptions());
  expect(result).toMatchObject({ kind: "ok", usage: { known: false } });
  if (!result.usage.known)
    expect(result.usage.reservedCostMicros).toBeGreaterThan(0);
});

test("a gateway built for another width asks for it, reports it and refuses vectors of the default width", async () => {
  const harness = createLlmHarness(
    [() => json(embeddings(1, {}, 8)), () => json(embeddings(1))],
    { embeddingDims: 8 },
  );
  expect(harness.gateway.embedding).toEqual({
    model: "text-embedding-3-small",
    dims: 8,
  });
  const result = await harness.gateway.embed(["a"], callOptions());
  expect(result).toMatchObject({ kind: "ok" });
  if (result.kind === "ok") expect(result.value[0]).toHaveLength(8);
  expect(await harness.requests[0]!.json()).toMatchObject({ dimensions: 8 });
  expect(await harness.gateway.embed(["a"], callOptions())).toMatchObject({
    kind: "invalid_output",
  });
});

test("embed inputs out of bounds are caller bugs", async () => {
  const harness = createLlmHarness([]);
  for (const texts of [
    [],
    [" "],
    ["x".repeat(16 * 1024 + 1)],
    Array.from({ length: 129 }, () => "x"),
  ])
    await expect(harness.gateway.embed(texts, callOptions())).rejects.toThrow(
      AppError,
    );
  expect(harness.requests).toHaveLength(0);
});

const wav = new Uint8Array([0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4]);

test("transcribe uploads the audio with language hints and prices it per minute", async () => {
  const harness = createLlmHarness([
    () =>
      json({
        text: "  The cafe opens at two.  ",
        languages: [{ code: "en" }],
        usage: { type: "duration", seconds: 30 },
      }),
  ]);
  const result = await harness.gateway.transcribe(
    {
      mediaType: "audio/wav",
      bytes: wav,
      durationSeconds: 30,
      languages: ["en", "ms"],
    },
    callOptions(),
  );
  expect(result).toEqual({
    kind: "ok",
    value: { text: "The cafe opens at two.", languages: ["en"] },
    // Half a minute at 0.0045 USD per minute.
    usage: {
      known: true,
      inputTokens: 0,
      outputTokens: 0,
      reasoningTokens: 0,
      cachedTokens: 0,
      costMicros: 2250,
    },
  });
  const request = harness.requests[0]!;
  expect(request.url).toBe("https://api.openai.com/v1/audio/transcriptions");
  const form = await request.formData();
  expect(form.getAll("model")[0]).toBe("gpt-transcribe");
  expect(form.getAll("response_format")[0]).toBe("json");
  expect(form.getAll("languages[]")).toEqual(["en", "ms"]);
  const file = form.getAll("file")[0];
  expect(file).toBeInstanceOf(Blob);
  if (!(file instanceof Blob)) throw new Error("missing file");
  expect(new Uint8Array(await file.arrayBuffer())).toEqual(wav);
});

test("transcripts without usage reserve whole minutes and empty text is invalid", async () => {
  const harness = createLlmHarness([
    () => json({ text: "Hello" }),
    () => json({ text: "  ", usage: { type: "duration", seconds: 3 } }),
  ]);
  const audio = {
    mediaType: "audio/mpeg",
    bytes: new Uint8Array([1, 2, 3]),
    durationSeconds: 61,
  } as const;
  expect(await harness.gateway.transcribe(audio, callOptions())).toEqual({
    kind: "ok",
    value: { text: "Hello", languages: [] },
    usage: { known: false, reservedCostMicros: 9000 },
  });
  expect(await harness.gateway.transcribe(audio, callOptions())).toMatchObject({
    kind: "invalid_output",
    retryable: false,
  });
  await expect(
    harness.gateway.transcribe(
      { ...audio, durationSeconds: Number.NaN },
      callOptions(),
    ),
  ).rejects.toThrow(AppError);
});

const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]);

test("describe_media sends the image as a data URL", async () => {
  const harness = createLlmHarness([
    () => json(textOutput({ text: "OPEN 14:00" })),
  ]);
  const result = await harness.gateway.callStructured(
    "describe_media",
    { mediaType: "image/png", bytes: png },
    callOptions(),
  );
  expect(result).toMatchObject({ kind: "ok", value: { text: "OPEN 14:00" } });
  const body = (await harness.requests[0]!.json()) as { input: unknown[] };
  expect(body.input[1]).toEqual({
    role: "user",
    content: [
      {
        type: "input_image",
        image_url: `data:image/png;base64,${Buffer.from(png).toString("base64")}`,
        detail: "auto",
      },
    ],
  });
});

test("describe_media rejects bytes that do not match the declared image type", async () => {
  const harness = createLlmHarness([]);
  for (const image of [
    { mediaType: "image/jpeg", bytes: png },
    { mediaType: "image/png", bytes: new Uint8Array(0) },
    {
      mediaType: "image/webp",
      bytes: new TextEncoder().encode("RIFF0000WEBX"),
    },
  ] as const)
    await expect(
      harness.gateway.callStructured("describe_media", image, callOptions()),
    ).rejects.toThrow(AppError);
  expect(harness.requests).toHaveLength(0);
});
