import { expect, test } from "bun:test";

import {
  buildOpenAIVisionRequest,
  parseOpenAIVisionResponse,
  requestOpenAIVision,
  validatePinnedVisionFixture,
  type OpenAIVisionFetch,
} from "./openai-vision-synthetic.js";

function syntheticPng(byteLength = 32): Uint8Array {
  const bytes = new Uint8Array(byteLength);
  bytes.set([137, 80, 78, 71, 13, 10, 26, 10]);
  return bytes;
}

function response(
  output: unknown = [
    {
      type: "message",
      role: "assistant",
      status: "completed",
      content: [
        {
          type: "output_text",
          text: JSON.stringify({ text: "English\n中文\nMalay" }),
        },
      ],
    },
  ],
  usage: unknown = { input_tokens: 12, output_tokens: 8, total_tokens: 20 },
  status = "completed",
): Record<string, unknown> {
  return { object: "response", status, model: "gpt-6-luna", output, usage };
}

test("pins the operator fixture while tests use independent in-memory PNG bytes", () => {
  expect(validatePinnedVisionFixture("other", syntheticPng()).kind).toBe(
    "not_allowlisted",
  );
  expect(validatePinnedVisionFixture("cafe_notice", syntheticPng()).kind).toBe(
    "not_allowlisted",
  );
  expect(
    validatePinnedVisionFixture("cafe_notice", new Uint8Array([1, 2, 3])).kind,
  ).toBe("invalid_png");
});

test("builds one bounded low-effort Luna Responses request with a PNG data URI", () => {
  const built = buildOpenAIVisionRequest(syntheticPng());
  expect(built.kind).toBe("ready");
  if (built.kind !== "ready") return;
  expect(Buffer.byteLength(built.body, "utf8")).toBeLessThanOrEqual(48 * 1024);
  expect(built.request).toMatchObject({
    model: "gpt-6-luna",
    store: false,
    background: false,
    reasoning: { effort: "low" },
    max_output_tokens: 1024,
    text: {
      format: {
        type: "json_schema",
        name: "cafe_notice_transcription_v1",
        strict: true,
        schema: {
          type: "object",
          properties: { text: { type: "string" } },
          required: ["text"],
          additionalProperties: false,
        },
      },
    },
  });
  expect(built.request.input[0]?.content[0]?.type).toBe("input_text");
  expect(built.request.input[0]?.content[1]).toMatchObject({
    type: "input_image",
    detail: "auto",
    image_url: `data:image/png;base64,${Buffer.from(syntheticPng()).toString("base64")}`,
  });
  expect(buildOpenAIVisionRequest(new Uint8Array([1, 2, 3]))).toEqual({
    kind: "invalid_image",
  });
  expect(buildOpenAIVisionRequest(syntheticPng(32 * 1024 + 1))).toEqual({
    kind: "image_too_large",
  });
});

test("validates transcription text and exact token usage", () => {
  expect(parseOpenAIVisionResponse(response())).toEqual({
    kind: "ready",
    text: "English\n中文\nMalay",
    model: "gpt-6-luna",
    inputTokens: 12,
    outputTokens: 8,
  });
  expect(
    parseOpenAIVisionResponse(
      response([
        {
          type: "message",
          role: "assistant",
          status: "completed",
          content: [
            { type: "output_text", text: JSON.stringify({ text: " " }) },
          ],
        },
      ]),
    ).kind,
  ).toBe("malformed_response");
  expect(
    parseOpenAIVisionResponse(
      response([
        {
          type: "message",
          role: "assistant",
          status: "completed",
          content: [
            {
              type: "output_text",
              text: JSON.stringify({ text: "x".repeat(4001) }),
            },
          ],
        },
      ]),
    ).kind,
  ).toBe("malformed_response");
  expect(
    parseOpenAIVisionResponse(
      response([
        {
          type: "message",
          role: "assistant",
          status: "completed",
          content: [
            {
              type: "output_text",
              text: JSON.stringify({ text: "x", extra: true }),
            },
          ],
        },
      ]),
    ).kind,
  ).toBe("malformed_response");
  const missingUsage = response();
  delete missingUsage.usage;
  expect(parseOpenAIVisionResponse(missingUsage).kind).toBe("usage_unknown");
  expect(
    parseOpenAIVisionResponse(
      response(undefined, {
        input_tokens: 1,
        output_tokens: 2,
        total_tokens: 9,
      }),
    ).kind,
  ).toBe("usage_unknown");
  expect(
    parseOpenAIVisionResponse({ ...response(), model: "other" }).kind,
  ).toBe("malformed_response");
});

test("classifies incomplete, refused, and malformed model outcomes", () => {
  expect(
    parseOpenAIVisionResponse(response([], undefined, "incomplete")),
  ).toEqual({
    kind: "incomplete",
  });
  expect(parseOpenAIVisionResponse(response([], undefined, "refused"))).toEqual(
    {
      kind: "refused",
    },
  );
  expect(
    parseOpenAIVisionResponse(
      response([
        {
          type: "message",
          role: "assistant",
          status: "completed",
          content: [{ type: "refusal", refusal: "Cannot help" }],
        },
      ]),
    ),
  ).toEqual({ kind: "refused" });
  expect(parseOpenAIVisionResponse(null)).toEqual({
    kind: "malformed_response",
  });
  expect(
    parseOpenAIVisionResponse({ ...response(), status: "queued" }),
  ).toEqual({
    kind: "malformed_response",
  });
});

test("sends exactly one foreground request and returns bounded parsed output", async () => {
  const image = syntheticPng();
  let calls = 0;
  const fetcher: r<OpenAIVisionFetch> = async (
    url: string,
    init: re<RequestInit>,
  ) => {
    calls += 1;
    expect(url).toBe("https://api.openai.com/v1/responses");
    expect(init.method).toBe("POST");
    expect(init.headers).toEqual({
      Authorization: "Bearer synthetic-key",
      "Content-Type": "application/json",
    });
    expect(init.redirect).toBe("error");
    expect(init.cache).toBe("no-store");
    expect(init.signal).toBeInstanceOf(AbortSignal);
    const body = JSON.parse(String(init.body)) as { input: unknown[] };
    expect(body.input).toHaveLength(1);
    return Response.json(response());
  };
  expect(
    await requestOpenAIVision(image, "synthetic-key", fetcher),
  ).toMatchObject({
    kind: "ready",
    text: "English\n中文\nMalay",
  });
  expect(calls).toBe(1);
});

test("returns typed HTTP, transport, oversized, and malformed response failures", async () => {
  const image = syntheticPng();
  expect(
    await requestOpenAIVision(
      image,
      "synthetic-key",
      async () => new Response("private body", { status: 429 }),
    ),
  ).toEqual({ kind: "http_error", status: 429 });
  expect(
    await requestOpenAIVision(image, "synthetic-key", async () => {
      throw new Error("private transport detail");
    }),
  ).toEqual({ kind: "transport_error" });
  expect(
    await requestOpenAIVision(
      image,
      "synthetic-key",
      async () => new Response("x".repeat(16 * 1024 + 1)),
    ),
  ).toEqual({ kind: "response_too_large" });
  expect(
    await requestOpenAIVision(
      image,
      "synthetic-key",
      async () => new Response("not-json"),
    ),
  ).toEqual({ kind: "malformed_response" });
  expect(await requestOpenAIVision(image, "bad\nkey")).toEqual({
    kind: "transport_error",
  });
});

test("keeps body cancellation rejection as a typed content-free failure", async () => {
  const stream = new ReadableStream<Uint8Array>({
    start(controller: wr<ReadableStreamDefaultController<Uint8Array>>) {
      controller.enqueue(new TextEncoder().encode("private error body"));
    },
  });
  const responseWithLockedBody = new Response(stream, { status: 503 });
  const lock = responseWithLockedBody.body?.getReader();
  expect(lock).toBeDefined();
  expect(
    await requestOpenAIVision(
      syntheticPng(),
      "synthetic-key",
      async () => responseWithLockedBody,
    ),
  ).toEqual({ kind: "transport_error" });
  lock?.releaseLock();
});

test("keeps a provider stream read error as a typed content-free failure", async () => {
  const erroredStream = new ReadableStream<Uint8Array>({
    start(controller: wr<ReadableStreamDefaultController<Uint8Array>>) {
      controller.error(new Error("private stream error"));
    },
  });
  expect(
    await requestOpenAIVision(
      syntheticPng(),
      "synthetic-key",
      async () => new Response(erroredStream),
    ),
  ).toEqual({ kind: "transport_error" });
});
