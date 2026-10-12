import { expect, test } from "bun:test";
import {
  callOptions,
  createLlmHarness,
  json,
  reasoningItem,
  responsesJson,
  textOutput,
  toolCallItem,
} from "../../../support/llm-fake";

const input = {
  replyLanguage: "en",
  target: "When is the workshop?",
  observedReplies: [],
  memories: [],
};
const definitions = [
  {
    name: "read_messages",
    description: "Reads earlier messages of the chat.",
    parameters: {
      type: "object",
      properties: { before: { type: "string" } },
      required: ["before"],
      additionalProperties: false,
    },
  },
];
const toolTurn = (...calls: readonly r<ReturnType<typeof toolCallItem>>[]) =>
  json(responsesJson([reasoningItem, ...calls]));

test("a tool call runs the callback and feeds its result back", async () => {
  const calls: unknown[] = [];
  const harness = createLlmHarness([
    () => toolTurn(toolCallItem("call_1", "read_messages", '{"before":"m9"}')),
    () => json(textOutput({ options: [{ text: "It is on 5 October." }] })),
  ]);
  const result = await harness.gateway.callStructured(
    "generate_suggestion",
    input,
    {
      ...callOptions(),
      tools: {
        definitions,
        maxCalls: 3,
        onToolCall: async (call) => {
          calls.push(call);
          return { messages: ["The workshop is on 5 October."] };
        },
      },
    },
  );
  expect(result).toMatchObject({
    kind: "ok",
    value: { options: [{ text: "It is on 5 October." }] },
    // Two turns of 100 input and 20 output tokens each.
    usage: { known: true, inputTokens: 200, outputTokens: 40, costMicros: 40 },
  });
  expect(calls).toEqual([
    { name: "read_messages", arguments: { before: "m9" } },
  ]);
  const first = (await harness.requests[0]!.json()) as Record<string, unknown>;
  expect(first.tools).toEqual([
    { type: "function", strict: true, ...definitions[0] },
  ]);
  expect(first.tool_choice).toBe("auto");
  const second = (await harness.requests[1]!.json()) as {
    input: unknown[];
  };
  expect(second.input.slice(2)).toEqual([
    reasoningItem,
    toolCallItem("call_1", "read_messages", '{"before":"m9"}'),
    {
      type: "function_call_output",
      call_id: "call_1",
      output: JSON.stringify({ messages: ["The workshop is on 5 October."] }),
    },
  ]);
  expect(
    harness.requests.map((request: Request) =>
      request.headers.get("x-client-request-id"),
    ),
  ).toEqual(["job-1.window-1.0", "job-1.window-1.1"]);
  expect(harness.logs()).toContainEqual(
    expect.objectContaining({ event: "llm.call", count: 2, kind: "ok" }),
  );
});

test("the loop is bounded by the call budget", async () => {
  let invoked = 0;
  const harness = createLlmHarness([
    () =>
      toolTurn(
        toolCallItem("call_1", "read_messages", '{"before":"m9"}'),
        toolCallItem("call_2", "read_messages", '{"before":"m8"}'),
      ),
    () =>
      toolTurn(
        toolCallItem("call_3", "read_messages", '{"before":"m7"}'),
        toolCallItem("call_4", "read_messages", '{"before":"m6"}'),
      ),
    () => toolTurn(toolCallItem("call_5", "read_messages", '{"before":"m5"}')),
  ]);
  const result = await harness.gateway.callStructured(
    "generate_suggestion",
    input,
    {
      ...callOptions(),
      tools: {
        definitions,
        maxCalls: 3,
        onToolCall: async () => {
          invoked++;
          return { messages: [] };
        },
      },
    },
  );
  // The model kept calling after the budget forced an answer: its output is unusable.
  expect(result).toMatchObject({
    kind: "invalid_output",
    usage: { known: true, inputTokens: 300 },
  });
  expect(invoked).toBe(3);
  expect(harness.requests).toHaveLength(3);
  const second = (await harness.requests[1]!.json()) as {
    input: { type?: string; output?: string }[];
    tool_choice: string;
  };
  expect(second.tool_choice).toBe("auto");
  const third = (await harness.requests[2]!.json()) as {
    input: { type?: string; call_id?: string; output?: string }[];
    tool_choice: string;
  };
  expect(third.tool_choice).toBe("none");
  expect(
    third.input.find(
      (item) =>
        item.type === "function_call_output" && item.call_id === "call_4",
    )?.output,
  ).toBe(JSON.stringify({ error: "call_budget_exhausted" }));
});

test("unknown tools, malformed arguments and oversized results never reach the model raw", async () => {
  const seen: unknown[] = [];
  const harness = createLlmHarness([
    () =>
      toolTurn(
        toolCallItem("call_1", "delete_chat", "{}"),
        toolCallItem("call_2", "read_messages", "{not json"),
        toolCallItem("call_3", "read_messages", '{"before":"big"}'),
      ),
    () => json(textOutput({ options: [{ text: "Done." }] })),
  ]);
  const result = await harness.gateway.callStructured(
    "generate_suggestion",
    input,
    {
      ...callOptions(),
      tools: {
        definitions,
        maxCalls: 5,
        onToolCall: async (call) => {
          seen.push(call);
          return { text: "x".repeat(81 * 1024) };
        },
      },
    },
  );
  expect(result).toMatchObject({ kind: "ok" });
  expect(seen).toEqual([
    { name: "read_messages", arguments: { before: "big" } },
  ]);
  const second = (await harness.requests[1]!.json()) as {
    input: { call_id?: string; output?: string }[];
  };
  const outputs = Object.fromEntries(
    second.input
      .filter((item) => item.call_id !== undefined && item.output !== undefined)
      .map((item) => [item.call_id, item.output]),
  );
  expect(outputs).toEqual({
    call_1: JSON.stringify({ error: "unknown_tool" }),
    call_2: JSON.stringify({ error: "invalid_arguments" }),
    call_3: JSON.stringify({ error: "result_too_large" }),
  });
});

test("tool calls without a tool loop are invalid output", async () => {
  const harness = createLlmHarness([
    () => toolTurn(toolCallItem("call_1", "read_messages", "{}")),
  ]);
  expect(
    await harness.gateway.callStructured(
      "generate_suggestion",
      input,
      callOptions(),
    ),
  ).toMatchObject({ kind: "invalid_output" });
  expect(harness.requests).toHaveLength(1);
});

test("a failed later turn returns the usage of the turns before it", async () => {
  const harness = createLlmHarness(
    [
      () => toolTurn(toolCallItem("call_1", "read_messages", '{"before":"m"}')),
      () => {
        throw new DOMException("timed out", "TimeoutError");
      },
    ],
    {},
  );
  const result = await harness.gateway.callStructured(
    "generate_suggestion",
    input,
    {
      ...callOptions(),
      tools: { definitions, maxCalls: 1, onToolCall: async () => ({}) },
    },
  );
  expect(result.kind).toBe("timeout");
  // 20 micros known for the first turn plus the second turn's reserved cost.
  expect(result.usage.known).toBe(false);
  if (!result.usage.known)
    expect(result.usage.reservedCostMicros).toBeGreaterThan(20);
});
