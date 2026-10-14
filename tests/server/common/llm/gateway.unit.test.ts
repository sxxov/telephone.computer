import { createLlmGateway } from "@server/common/llm/gateway";
import { loadPrompts } from "@server/common/llm/prompts";
import { STRUCTURED_TASKS } from "@server/common/llm/tasks";
import { createLogger } from "@server/common/platform/logger";
import { AppError } from "@server/common/platform/errors";
import { expect, test } from "bun:test";
import { createManualClock } from "../../../support/clock";
import {
  callOptions,
  createLlmHarness,
  json,
  lunaReservedCost,
  messageItem,
  reasoningItem,
  responsesJson,
  status,
  textOutput,
  usage,
} from "../../../support/llm-fake";

const classifyInput = {
  participants: [{ id: "p1", name: "", self: false }],
  messages: [
    {
      id: "s1",
      sentAt: "2026-10-12T08:00:00.000Z",
      sender: "p1",
      text: "Can you join us?",
    },
  ],
  targets: ["s1"],
};
const classified = { targets: [{ id: "s1", replyable: true }] };

const suggestionInput = {
  replyLanguage: "en",
  target: "What time does the cafe open on Wednesday?",
  observedReplies: [],
  memories: ["The cafe opens at 14:00 on Wednesdays."],
};

test("an ok result carries the parsed value and priced usage", async () => {
  const harness = createLlmHarness([
    () =>
      json(
        textOutput(
          {
            options: [
              { text: "  It opens at 14:00.  " },
              { text: "14:00 on Wednesdays." },
              { text: "From 14:00 — see you there?" },
            ],
          },
          { usage: usage(1000, 300, { cached: 200, reasoning: 100 }) },
        ),
      ),
  ]);
  const result = await harness.gateway.callStructured(
    "generate_suggestion",
    suggestionInput,
    callOptions(),
  );
  expect(result).toEqual({
    kind: "ok",
    value: {
      options: [
        { text: "It opens at 14:00." },
        { text: "14:00 on Wednesdays." },
        { text: "From 14:00 — see you there?" },
      ],
    },
    // 800 uncached input at 0.10, 200 cached at 0.01, 200 output and 100 reasoning at 0.50 USD/M.
    usage: {
      known: true,
      inputTokens: 1000,
      outputTokens: 300,
      reasoningTokens: 100,
      cachedTokens: 200,
      costMicros: 232,
    },
  });
  const [request] = harness.requests;
  if (request === undefined) throw new Error("missing request");
  expect(request.url).toBe("https://api.openai.com/v1/responses");
  expect(request.headers.get("authorization")).toBe("Bearer test-key");
  expect(request.headers.get("x-client-request-id")).toBe("job-1.window-1.0");
  const body = (await request.json()) as Record<string, unknown>;
  expect(body).toMatchObject({
    model: "gpt-6-luna",
    store: false,
    background: false,
    reasoning: { effort: "low" },
    max_output_tokens: 2048,
    text: {
      format: {
        type: "json_schema",
        name: "reply_suggestion_options_v1",
        strict: true,
      },
    },
  });
  expect(body.tools).toBeUndefined();
  expect(body.input).toEqual([
    {
      role: "developer",
      content: loadPrompts().get("generate_suggestion")?.text,
    },
    { role: "user", content: JSON.stringify(suggestionInput) },
  ]);
});

test("a dated snapshot of the model family is accepted and another model is not", async () => {
  const harness = createLlmHarness([
    () => json(textOutput(classified, { model: "gpt-6-luna-2026-09-01" })),
    () => json(textOutput(classified, { model: "gpt-6-luna-mini" })),
  ]);
  const input = classifyInput;
  expect(
    await harness.gateway.callStructured(
      "classify_replyability",
      input,
      callOptions(),
    ),
  ).toMatchObject({ kind: "ok", value: classified });
  expect(
    await harness.gateway.callStructured(
      "classify_replyability",
      input,
      callOptions(),
    ),
  ).toMatchObject({ kind: "invalid_output", retryable: true });
});

test("refusals are typed and never retried", async () => {
  const harness = createLlmHarness([
    () =>
      json(responsesJson([messageItem({ type: "refusal", refusal: "no" })])),
    () =>
      json(
        responsesJson([], {
          status: "incomplete",
          incomplete_details: { reason: "content_filter" },
        }),
      ),
  ]);
  for (let index = 0; index < 2; index++)
    expect(
      await harness.gateway.callStructured(
        "generate_suggestion",
        suggestionInput,
        callOptions(),
      ),
    ).toEqual({
      kind: "refused",
      retryable: false,
      usage: {
        known: true,
        inputTokens: 100,
        outputTokens: 20,
        reasoningTokens: 0,
        cachedTokens: 0,
        costMicros: 20,
      },
    });
  expect(harness.requests).toHaveLength(2);
});

test("funded but unusable answers are invalid_output and never repeated", async () => {
  const cases: { reply: () => Response; retryable: boolean }[] = [
    {
      reply: () =>
        json(
          responsesJson([
            messageItem({ type: "output_text", text: "not json" }),
          ]),
        ),
      retryable: true,
    },
    {
      reply: () => json(textOutput({ options: [{ text: "hi" }], extra: 1 })),
      retryable: true,
    },
    {
      reply: () => json(textOutput({ options: [{ text: "   " }] })),
      retryable: true,
    },
    {
      reply: () =>
        json(
          responsesJson([reasoningItem], {
            status: "incomplete",
            incomplete_details: { reason: "max_output_tokens" },
          }),
        ),
      retryable: false,
    },
    { reply: () => json(responsesJson([reasoningItem])), retryable: true },
    {
      reply: () => json(responsesJson([{ type: "web_search_call" }])),
      retryable: true,
    },
    {
      reply: () => new Response("{", { status: 200 }),
      retryable: true,
    },
    {
      reply: () => new Response("x".repeat(1024 * 1024 + 1), { status: 200 }),
      retryable: true,
    },
  ];
  for (const { reply, retryable } of cases) {
    const harness = createLlmHarness([reply]);
    const result = await harness.gateway.callStructured(
      "generate_suggestion",
      suggestionInput,
      callOptions(),
    );
    expect(result).toMatchObject({ kind: "invalid_output", retryable });
    expect(harness.requests).toHaveLength(1);
  }
});

test("a valid output with unknown usage is ok and keeps the reserved cost", async () => {
  for (const unusable of [
    undefined,
    { input_tokens: 10, output_tokens: 5, total_tokens: 99 },
    { input_tokens: -1, output_tokens: 5, total_tokens: 4 },
  ]) {
    const harness = createLlmHarness([
      () =>
        json({
          ...textOutput({ options: [{ text: "It opens at 14:00." }] }),
          usage: unusable,
        }),
    ]);
    const result = await harness.gateway.callStructured(
      "generate_suggestion",
      suggestionInput,
      callOptions(),
    );
    const bytes = Buffer.byteLength(await harness.requests[0]!.text(), "utf8");
    expect(result).toEqual({
      kind: "ok",
      value: { options: [{ text: "It opens at 14:00." }] },
      usage: {
        known: false,
        reservedCostMicros: lunaReservedCost(bytes, 2048),
      },
    });
    expect(harness.logs()).toContainEqual(
      expect.objectContaining({
        event: "llm.call",
        state: "usage_unknown",
        costMicros: lunaReservedCost(bytes, 2048),
      }),
    );
  }
});

test("a timeout or dropped connection after sending is not repeated", async () => {
  for (const [error, kind] of [
    [new DOMException("timed out", "TimeoutError"), "timeout"],
    [new TypeError("socket closed"), "provider_error"],
  ] as const) {
    const harness = createLlmHarness([
      () => {
        throw error;
      },
    ]);
    const result = await harness.gateway.callStructured(
      "classify_replyability",
      classifyInput,
      callOptions(),
    );
    const bytes = Buffer.byteLength(await harness.requests[0]!.text(), "utf8");
    expect(result).toEqual({
      kind,
      retryable: true,
      usage: {
        known: false,
        reservedCostMicros: lunaReservedCost(
          bytes,
          STRUCTURED_TASKS.classify_replyability.maxOutputTokens,
        ),
      },
    });
    expect(harness.requests).toHaveLength(1);
  }
});

test("an unexpected transport exception propagates", async () => {
  const harness = createLlmHarness([
    () => {
      throw new RangeError("bug");
    },
  ]);
  await expect(
    harness.gateway.callStructured(
      "generate_suggestion",
      suggestionInput,
      callOptions(),
    ),
  ).rejects.toBeInstanceOf(RangeError);
});

test("client errors are provider_error without retry and 5xx retries are bounded", async () => {
  const client = createLlmHarness([() => status(400)]);
  expect(
    await client.gateway.callStructured(
      "generate_suggestion",
      suggestionInput,
      callOptions(),
    ),
  ).toEqual({
    kind: "provider_error",
    retryable: false,
    usage: {
      known: true,
      inputTokens: 0,
      outputTokens: 0,
      reasoningTokens: 0,
      cachedTokens: 0,
      costMicros: 0,
    },
  });
  expect(client.requests).toHaveLength(1);
  const server = createLlmHarness([
    () => status(500),
    () => status(502),
    () => status(503),
  ]);
  expect(
    await server.gateway.callStructured(
      "generate_suggestion",
      suggestionInput,
      callOptions(),
    ),
  ).toMatchObject({
    kind: "provider_error",
    retryable: true,
    usage: { known: true, costMicros: 0 },
  });
  expect(server.requests).toHaveLength(3);
  // Full jitter with random 0.5: half of 500 ms, then half of 1,000 ms.
  expect(server.delays).toEqual([250, 500]);
  expect(
    server.requests.map((request: Request) =>
      request.headers.get("x-client-request-id"),
    ),
  ).toEqual(["job-1.window-1.0", "job-1.window-1.1", "job-1.window-1.2"]);
});

test("a caller abort before sending costs nothing and during a request keeps the reserved cost", async () => {
  const before = createLlmHarness([]);
  const aborted = new AbortController();
  aborted.abort();
  expect(
    await before.gateway.callStructured(
      "generate_suggestion",
      suggestionInput,
      callOptions(aborted.signal),
    ),
  ).toMatchObject({ kind: "timeout", usage: { known: true, costMicros: 0 } });
  expect(before.requests).toHaveLength(0);
  const during = new AbortController();
  const harness = createLlmHarness([
    () => {
      during.abort();
      throw new DOMException("aborted", "AbortError");
    },
  ]);
  expect(
    await harness.gateway.callStructured(
      "generate_suggestion",
      suggestionInput,
      callOptions(during.signal),
    ),
  ).toMatchObject({ kind: "timeout", usage: { known: false } });
});

test("telemetry is content-free and covers every call", async () => {
  const harness = createLlmHarness([
    () => json(textOutput({ options: [{ text: "SECRET-REPLY" }] })),
    () => status(400),
  ]);
  const secretInput = { ...suggestionInput, target: "SECRET-TARGET" };
  await harness.gateway.callStructured(
    "generate_suggestion",
    secretInput,
    callOptions(),
  );
  await harness.gateway.callStructured(
    "generate_suggestion",
    secretInput,
    callOptions(),
  );
  const logs = harness.logs();
  expect(logs).toEqual([
    {
      level: "info",
      service: "test",
      event: "llm.call",
      task: "generate_suggestion",
      model: "gpt-6-luna",
      tenantId: "tenant-1",
      kind: "ok",
      count: 1,
      durationMs: 0,
      state: "usage_known",
      costMicros: 20,
      tokensIn: 100,
      tokensOut: 20,
    },
    expect.objectContaining({
      level: "warn",
      event: "llm.call",
      kind: "provider_error",
      code: "http_400",
      tokensIn: 0,
    }),
  ]);
  const text = JSON.stringify(logs);
  for (const content of ["SECRET", "cafe", "concise"])
    expect(text).not.toContain(content);
});

test("invalid options and oversized requests are caller bugs", async () => {
  const harness = createLlmHarness([]);
  for (const options of [
    { ...callOptions(), idempotencyKey: "has space" },
    { ...callOptions(), tenantId: "" },
    { ...callOptions(), idempotencyKey: "x".repeat(129) },
  ])
    expect(() =>
      harness.gateway.callStructured(
        "generate_suggestion",
        suggestionInput,
        options,
      ),
    ).toThrow(AppError);
  await expect(
    harness.gateway.callStructured(
      "generate_suggestion",
      {
        ...suggestionInput,
        memories: [
          "m".repeat(STRUCTURED_TASKS.generate_suggestion.maxRequestBytes),
        ],
      },
      callOptions(),
    ),
  ).rejects.toMatchObject({ code: "llm_request_too_large" });
  expect(harness.requests).toHaveLength(0);
  const logger = createLogger({ service: "test", strict: true });
  for (const key of ["", "sk-1\nInjected: header"])
    expect(() =>
      createLlmGateway(
        key,
        async () => status(500),
        createManualClock(),
        logger,
      ),
    ).toThrow(AppError);
});
