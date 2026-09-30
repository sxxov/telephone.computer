import { expect, test } from "bun:test";

import {
  buildOpenAIReplyabilityRequest,
  classifyOpenAIReplyability,
  OPENAI_REPLYABILITY_EFFORT,
  OPENAI_REPLYABILITY_MODEL,
  OPENAI_REPLYABILITY_PROMPT,
  parseOpenAIReplyabilityResponse,
  type ReplyabilityTextWindow,
} from "../../packages/suggest/src/openai-replyability.js";
import type { OpenAIRequest } from "../../packages/suggest/src/openai-responses.js";
import { OPENAI_REPLYABILITY_SYNTHETIC_FIXTURES } from "../integration/openai-replyability-synthetic.js";

const window: ReplyabilityTextWindow = {
  targetText: "Are you free tomorrow?",
  precedingTexts: ["I might be!", "What time works for you?"],
};

type MockResponse = {
  object: "response";
  status: string;
  model: string;
  output: unknown[];
  usage?: { input_tokens: number; output_tokens: number; total_tokens: number };
};

function responseBody(
  replyable: boolean,
  outputOptions: r<{ reasoning?: boolean; duplicate?: boolean }> = {},
): MockResponse {
  const message = {
    type: "message",
    role: "assistant",
    status: "completed",
    content: [
      {
        type: "output_text",
        text: JSON.stringify({ replyable }),
      },
    ],
  };
  const output: unknown[] = [];
  if (outputOptions.reasoning === true) output.push({ type: "reasoning" });
  output.push(message);
  if (outputOptions.duplicate === true) output.push(message);
  return {
    object: "response",
    status: "completed",
    model: OPENAI_REPLYABILITY_MODEL,
    output,
    usage: { input_tokens: 15, output_tokens: 4, total_tokens: 19 },
  };
}

function fakeResponse(body: string, status = 200): Response {
  return new Response(body, { status });
}

test("projects English, Chinese, and Malay text as data only", () => {
  const languageSamples: readonly ReplyabilityTextWindow[] = [
    {
      targetText: "Can you join us tomorrow?",
      precedingTexts: ["Yes, I can."],
    },
    {
      targetText: "你明天可以加入我们吗？",
      precedingTexts: ["可以，我能参加。"],
    },
    {
      targetText: "Boleh sertai kami esok?",
      precedingTexts: ["Ya, saya boleh."],
    },
  ];
  for (const sample of languageSamples) {
    const built = buildOpenAIReplyabilityRequest(sample);
    expect(built.kind).toBe("ready");
    if (built.kind !== "ready") continue;
    expect(built.request.input).toHaveLength(2);
    expect(built.request.input[1]?.content).toContain(sample.targetText);
    expect(built.request.input[1]?.content).toContain(
      sample.precedingTexts?.[0] ?? "",
    );
    expect(built.request.input[1]?.content).not.toContain("replyable");
  }
});

test("keeps fixed English, Chinese, and Malay negative fixtures contextual", () => {
  const negativeNames = ["en_negative", "zh_negative", "ms_negative"] as const;
  expect(Object.keys(OPENAI_REPLYABILITY_SYNTHETIC_FIXTURES).sort()).toEqual([
    "en",
    "en_negative",
    "injection",
    "ms",
    "ms_negative",
    "zh",
    "zh_negative",
  ]);
  for (const name of negativeNames) {
    const fixture = OPENAI_REPLYABILITY_SYNTHETIC_FIXTURES[name];
    expect(fixture.precedingTexts.length).toBeGreaterThan(0);
    expect(fixture.precedingTexts.length).toBeLessThanOrEqual(2);
    const built = buildOpenAIReplyabilityRequest(fixture);
    expect(built.kind).toBe("ready");
    if (built.kind !== "ready") continue;
    const userInput = built.request.input[1]?.content ?? "";
    expect(userInput).toContain(fixture.targetText);
    for (const precedingText of fixture.precedingTexts) {
      expect(userInput).toContain(precedingText);
    }
  }
  expect(OPENAI_REPLYABILITY_SYNTHETIC_FIXTURES.en_negative.targetText).toBe(
    "Thanks, noted.",
  );
  expect(OPENAI_REPLYABILITY_SYNTHETIC_FIXTURES.zh_negative.targetText).toBe(
    "收到，谢谢。",
  );
  expect(OPENAI_REPLYABILITY_SYNTHETIC_FIXTURES.ms_negative.targetText).toBe(
    "Baik, terima kasih.",
  );
});

test("uses fixed Luna settings and a strict boolean JSON schema", () => {
  const built = buildOpenAIReplyabilityRequest(window);
  expect(built.kind).toBe("ready");
  if (built.kind !== "ready") return;
  expect(OPENAI_REPLYABILITY_MODEL).toBe("gpt-6-luna");
  expect(OPENAI_REPLYABILITY_PROMPT).toBe("replyability-v1");
  expect(OPENAI_REPLYABILITY_EFFORT).toBe("low");
  expect(built.request).toMatchObject({
    model: "gpt-6-luna",
    store: false,
    background: false,
    reasoning: { effort: "low" },
    max_output_tokens: 256,
    text: {
      format: {
        type: "json_schema",
        name: "replyability_v1",
        strict: true,
        schema: {
          type: "object",
          properties: { replyable: { type: "boolean" } },
          required: ["replyable"],
          additionalProperties: false,
        },
      },
    },
  });
});

test("distinguishes unavailable context from a valid empty history window", () => {
  expect(
    buildOpenAIReplyabilityRequest({ ...window, precedingTexts: null }),
  ).toEqual({
    kind: "context_unavailable",
  });
  expect(
    buildOpenAIReplyabilityRequest({ ...window, precedingTexts: [] }).kind,
  ).toBe("ready");
});

test("enforces item counts, nonblank text, and UTF-8 byte bounds", () => {
  expect(
    buildOpenAIReplyabilityRequest({
      ...window,
      precedingTexts: Array.from({ length: 9 }, () => "Earlier message"),
    }).kind,
  ).toBe("invalid_input");
  expect(
    buildOpenAIReplyabilityRequest({ ...window, targetText: " \n " }).kind,
  ).toBe("invalid_input");
  expect(
    buildOpenAIReplyabilityRequest({ ...window, precedingTexts: [" "] }).kind,
  ).toBe("invalid_input");
  expect(
    buildOpenAIReplyabilityRequest({ ...window, targetText: "界".repeat(1334) })
      .kind,
  ).toBe("invalid_input");
  expect(
    buildOpenAIReplyabilityRequest({
      ...window,
      precedingTexts: ["é".repeat(1001)],
    }).kind,
  ).toBe("invalid_input");
  expect(
    buildOpenAIReplyabilityRequest({
      ...window,
      targetText: "target",
      precedingTexts: Array.from({ length: 8 }, () => "x".repeat(2000)),
    }).kind,
  ).toBe("request_too_large");
});

test("parses one completed boolean result and rejects non-ready cases", () => {
  expect(
    parseOpenAIReplyabilityResponse(responseBody(true, { reasoning: true })),
  ).toEqual({
    kind: "ready",
    replyable: true,
    model: OPENAI_REPLYABILITY_MODEL,
    inputTokens: 15,
    outputTokens: 4,
  });
  expect(
    parseOpenAIReplyabilityResponse({
      ...responseBody(false),
      status: "incomplete",
    }).kind,
  ).toBe("incomplete");
  const refused: MockResponse = {
    ...responseBody(false),
    output: [
      {
        type: "message",
        role: "assistant",
        status: "completed",
        content: [{ type: "refusal", refusal: "Cannot classify." }],
      },
    ],
  };
  expect(parseOpenAIReplyabilityResponse(refused).kind).toBe("refused");
  expect(
    parseOpenAIReplyabilityResponse(responseBody(false, { duplicate: true }))
      .kind,
  ).toBe("invalid_response");
  expect(
    parseOpenAIReplyabilityResponse({
      ...responseBody(false),
      output: [
        {
          type: "message",
          role: "assistant",
          status: "completed",
          content: [{ type: "output_text", text: '{"replyable":"yes"}' }],
        },
      ],
    }).kind,
  ).toBe("invalid_response");
});

test("rejects missing and inconsistent usage accounting", () => {
  const { usage: _usage, ...withoutUsage } = responseBody(true);
  expect(parseOpenAIReplyabilityResponse(withoutUsage).kind).toBe(
    "usage_unknown",
  );
  expect(
    parseOpenAIReplyabilityResponse({
      ...responseBody(true),
      usage: { input_tokens: 15, output_tokens: 4, total_tokens: 20 },
    }).kind,
  ).toBe("usage_unknown");
});

test("calls only the injected transport and maps HTTP, transport, and oversized responses", async () => {
  let calls = 0;
  let capturedUrl = "";
  let capturedOptions: RequestInit | undefined;
  const successFetch: OpenAIRequest = async (
    url: r<string>,
    options: re<RequestInit>,
  ) => {
    calls++;
    capturedUrl = url;
    capturedOptions = options;
    return fakeResponse(JSON.stringify(responseBody(true)));
  };
  const result = await classifyOpenAIReplyability(
    window,
    "test-key",
    successFetch,
  );
  expect(result.kind).toBe("ready");
  expect(calls).toBe(1);
  expect(capturedUrl).toBe("https://api.openai.com/v1/responses");
  expect(capturedOptions).toMatchObject({
    method: "POST",
    headers: {
      Authorization: "Bearer test-key",
      "Content-Type": "application/json",
    },
    redirect: "error",
    cache: "no-store",
  });
  expect(JSON.parse(String(capturedOptions?.body))).toMatchObject({
    store: false,
    background: false,
    max_output_tokens: 256,
  });

  const httpFetch: OpenAIRequest = async () => fakeResponse("", 429);
  expect(
    await classifyOpenAIReplyability(window, "test-key", httpFetch),
  ).toEqual({
    kind: "http_error",
    status: 429,
  });
  const throwingFetch: OpenAIRequest = async () => {
    throw new Error("offline fake transport");
  };
  expect(
    (await classifyOpenAIReplyability(window, "test-key", throwingFetch)).kind,
  ).toBe("transport_error");
  const largeFetch: OpenAIRequest = async () =>
    fakeResponse(`{"padding":"${"x".repeat(70_000)}"}`);
  expect(
    (await classifyOpenAIReplyability(window, "test-key", largeFetch)).kind,
  ).toBe("invalid_response");
});
