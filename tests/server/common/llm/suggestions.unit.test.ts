import { SUGGESTION_OPTIONS } from "@common/contracts/limits";
import { foldSuggestionOption } from "@server/common/llm/suggestions";
import { expect, test } from "bun:test";
import {
  callOptions,
  createLlmHarness,
  json,
  textOutput,
} from "../../../support/llm-fake";

const input = {
  replyLanguage: "en",
  target: "What time does the cafe open on Wednesday?",
  observedReplies: [],
  memories: ["The cafe opens at 14:00 on Wednesdays."],
};

async function suggest(value: unknown) {
  const harness = createLlmHarness([() => json(textOutput(value))]);
  const result = await harness.gateway.callStructured(
    "generate_suggestion",
    input,
    callOptions(),
  );
  return { result, harness };
}

test("one call asks for exactly SUGGESTION_OPTIONS options (C104)", async () => {
  const { harness } = await suggest({
    options: [{ text: "A" }, { text: "B" }, { text: "C" }],
  });
  expect(harness.requests).toHaveLength(1);
  const body = (await harness.requests[0]!.json()) as {
    text: { format: { schema: { properties: { options: unknown } } } };
  };
  expect(body.text.format.schema.properties.options).toMatchObject({
    type: "array",
    minItems: SUGGESTION_OPTIONS,
    maxItems: SUGGESTION_OPTIONS,
  });
});

test("options are distinct after case and whitespace folding, in order, never padded", async () => {
  const { result } = await suggest({
    options: [
      { text: "It opens at 14:00." },
      { text: "  it OPENS\tat   14:00. " },
      { text: "From 14:00 on Wednesdays — want to meet there?" },
    ],
  });
  // Fewer than SUGGESTION_OPTIONS is still ok; the suggest module counts the shortfall.
  expect(result).toMatchObject({
    kind: "ok",
    value: {
      options: [
        { text: "It opens at 14:00." },
        { text: "From 14:00 on Wednesdays — want to meet there?" },
      ],
    },
  });
  expect(foldSuggestionOption(" Ok　\n THANKS ")).toBe("ok thanks");
});

test("blank and oversized options are dropped; the 4,000-character cap is inclusive", async () => {
  const { result } = await suggest({
    options: [{ text: " \n " }, { text: "x".repeat(4_001) }, { text: "Sure." }],
  });
  expect(result).toMatchObject({
    kind: "ok",
    value: { options: [{ text: "Sure." }] },
  });
  const atCap = await suggest({ options: [{ text: "y".repeat(4_000) }] });
  expect(atCap.result).toMatchObject({
    kind: "ok",
    value: { options: [{ text: "y".repeat(4_000) }] },
  });
});

test("no valid option, or more options than requested, is invalid_output", async () => {
  for (const value of [
    { options: [] },
    { options: [{ text: "   " }, { text: "" }] },
    { options: [{ text: "A" }, { text: "B" }, { text: "C" }, { text: "D" }] },
    { options: [{ text: "A", tone: "warm" }] },
    { text: "A single legacy reply." },
  ]) {
    const { result, harness } = await suggest(value);
    expect(result).toMatchObject({ kind: "invalid_output", retryable: true });
    expect(harness.requests).toHaveLength(1);
  }
});

test("the eval judge returns one 1..5 score per option and a distinctness score", async () => {
  const judgeInput = {
    ...input,
    notes: "States 14:00.",
    options: ["It opens at 14:00.", "14:00 on Wednesdays."],
  };
  const harness = createLlmHarness([
    () => json(textOutput({ scores: [5, 4], distinctness: 3 })),
    () => json(textOutput({ scores: [6, 4], distinctness: 3 })),
    () => json(textOutput({ scores: [], distinctness: 3 })),
    () => json(textOutput({ scores: [4.5], distinctness: 3 })),
  ]);
  const judge = () =>
    harness.gateway.callStructured(
      "judge_suggestions",
      judgeInput,
      callOptions(),
    );
  expect(await judge()).toMatchObject({
    kind: "ok",
    value: { scores: [5, 4], distinctness: 3 },
  });
  for (let index = 0; index < 3; index++)
    expect(await judge()).toMatchObject({ kind: "invalid_output" });
  const body = (await harness.requests[0]!.json()) as {
    text: { format: { name: string } };
    input: { content: string }[];
  };
  expect(body.text.format.name).toBe("suggestion_scores_v1");
  expect(JSON.parse(body.input[1]!.content)).toEqual(judgeInput);
});
