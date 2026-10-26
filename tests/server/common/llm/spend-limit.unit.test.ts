import { expect, test } from "bun:test";
import {
  callOptions,
  createLlmHarness,
  json,
  textOutput,
} from "../../../support/llm-fake";

// OpenAI answers 429 for a rate limit and for a spend limit (C141); the body's code tells them apart. A spend limit
// is returned at once, unretried and unslept, because retrying it does nothing.

const input = {
  participants: [{ id: "p1", name: "", self: false }],
  messages: [
    {
      id: "s1",
      sentAt: "2026-10-12T08:00:00.000Z",
      sender: "p1",
      text: "Can you join us tomorrow?",
    },
  ],
  targets: ["s1"],
};
const ok = () => json(textOutput({ targets: [{ id: "s1", replyable: true }] }));
const MESSAGE = "You exceeded your current quota, please check your plan";

function limited(
  error: r<Record<string, unknown>>,
  headers: Record<string, string> = {},
) {
  return () =>
    new Response(JSON.stringify({ error: { message: MESSAGE, ...error } }), {
      status: 429,
      headers,
    });
}

const classify = (gateway: r<ReturnType<typeof createLlmHarness>["gateway"]>) =>
  gateway.callStructured("classify_replyability", input, callOptions());

test.each([
  [{ code: "project_spend_limit_exceeded", type: "invalid_request_error" }],
  [
    {
      code: "organization_spend_limit_exceeded",
      type: "invalid_request_error",
    },
  ],
  [
    {
      code: "organization_usage_limit_exceeded",
      type: "invalid_request_error",
    },
  ],
  [{ code: "credit_balance_exhausted", type: "invalid_request_error" }],
  [{ code: "insufficient_quota", type: "insufficient_quota" }],
  // The code or the type alone.
  [{ code: "insufficient_quota" }],
  [{ code: null, type: "insufficient_quota" }],
  // A limit OpenAI adds later in the same shape.
  [{ code: "workspace_spend_limit_exceeded" }],
])(
  "a 429 with %j is a spend limit: returned at once, unretried and unslept",
  async (error) => {
    const harness = createLlmHarness([limited(error), ok, ok]);
    expect(await classify(harness.gateway)).toEqual({
      kind: "spend_limited",
      retryable: true,
      usage: expect.objectContaining({ known: true, costMicros: 0 }),
    });
    expect(harness.requests).toHaveLength(1);
    expect(harness.delays).toEqual([]);
  },
);

test.each([
  [{ code: "rate_limit_exceeded", type: "requests" }],
  [{ code: "rate_limit_exceeded", type: "tokens" }],
  [{ type: "tokens" }],
  [{ code: "something_new", type: "invalid_request_error" }],
  // Close to a limit code, but not one.
  [{ code: "spend_limit_exceeded_soon" }],
  [{ code: "Project_Spend_Limit_Exceeded" }],
  [{ code: 429, type: 7 }],
  [{}],
])("a 429 with %j stays a rate limit: retried as before", async (error) => {
  const harness = createLlmHarness([
    limited(error, { "retry-after": "1" }),
    limited(error, { "retry-after": "1" }),
    ok,
  ]);
  expect(await classify(harness.gateway)).toMatchObject({ kind: "ok" });
  expect(harness.requests).toHaveLength(3);
  expect(harness.delays).toEqual([1_000, 1_000]);
});

test("a rate limit that keeps coming is rate_limited, not spend_limited", async () => {
  const rate = limited({ code: "rate_limit_exceeded", type: "requests" });
  const harness = createLlmHarness([rate, rate, rate]);
  expect(await classify(harness.gateway)).toMatchObject({
    kind: "rate_limited",
    retryable: true,
  });
  expect(harness.requests).toHaveLength(3);
});

test("a body that is not JSON, is not an error object, or is too large to read is a rate limit", async () => {
  // Larger than the few KiB the gateway reads of an error body.
  const big = JSON.stringify({
    error: { code: "insufficient_quota", message: "x".repeat(16 * 1024) },
  });
  const answers = [
    () => new Response("<html>slow down</html>", { status: 429 }),
    () => new Response("", { status: 429 }),
    () => new Response("null", { status: 429 }),
    () =>
      new Response(JSON.stringify({ error: "insufficient_quota" }), {
        status: 429,
      }),
    () => new Response(big, { status: 429 }),
  ];
  for (const answer of answers) {
    const harness = createLlmHarness([answer, answer, answer], {
      retry: { attempts: 3 },
    });
    expect(await classify(harness.gateway)).toMatchObject({
      kind: "rate_limited",
    });
    expect(harness.requests).toHaveLength(3);
  }
});

test("a spend limit ignores Retry-After, and a 5xx or another 4xx is never read as one", async () => {
  const long = createLlmHarness([
    limited({ code: "project_spend_limit_exceeded" }, { "retry-after": "5" }),
  ]);
  expect(await classify(long.gateway)).toMatchObject({
    kind: "spend_limited",
  });
  expect(long.delays).toEqual([]);

  const body = JSON.stringify({ error: { code: "insufficient_quota" } });
  const server = createLlmHarness(
    [() => new Response(body, { status: 503 }), ok],
    { retry: { attempts: 2 } },
  );
  expect(await classify(server.gateway)).toMatchObject({ kind: "ok" });
  const client = createLlmHarness([() => new Response(body, { status: 402 })]);
  expect(await classify(client.gateway)).toMatchObject({
    kind: "provider_error",
    retryable: false,
  });
});

test("the refusal is logged with its code and nothing from OpenAI's message, and does not trip the breaker", async () => {
  const refusal = limited({ code: "project_spend_limit_exceeded" });
  const harness = createLlmHarness(
    [refusal, refusal, refusal, refusal, refusal, refusal, ok],
    { breaker: { failures: 5 } },
  );
  for (let call = 0; call < 6; call++)
    expect(await classify(harness.gateway)).toMatchObject({
      kind: "spend_limited",
    });
  // Six refusals in a row, and the seventh call is still sent: a refusal is an answer, not an outage.
  expect(await classify(harness.gateway)).toMatchObject({ kind: "ok" });
  expect(harness.requests).toHaveLength(7);
  const calls = harness.logs().filter((line) => line.event === "llm.call");
  expect(calls[0]).toMatchObject({
    level: "warn",
    kind: "spend_limited",
    code: "project_spend_limit_exceeded",
    count: 1,
    costMicros: 0,
  });
  expect(JSON.stringify(harness.logs())).not.toContain("quota");
});
