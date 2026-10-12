import { expect, test } from "bun:test";
import type { SuggestionCase } from "../../evals/graders/cases";
import { judgeSuggestions } from "../../evals/graders/judge";
import { failure, options } from "../support/eval-results";
import {
  callOptions,
  createLlmHarness,
  json,
  status,
  textOutput,
} from "../support/llm-fake";

const item: SuggestionCase = {
  id: "en-test",
  tags: ["fact"],
  input: {
    replyLanguage: "en",
    target: "What time does the cafe open on Wednesday?",
    observedReplies: [],
    memories: ["The cafe opens at 14:00 on Wednesdays."],
  },
  expect: { notes: "States 14:00 without changing the time." },
};
const generated = options(
  "It opens at 14:00.",
  "14:00 on Wednesdays.",
  "From 14:00, want to go?",
);

test("scores map 1..5 to 0..1 and report the best, the mean and distinctness", async () => {
  const harness = createLlmHarness([
    () => json(textOutput({ scores: [5, 3, 1], distinctness: 4 })),
    () => json(textOutput({ scores: [2], distinctness: 1 })),
  ]);
  const first = await judgeSuggestions(
    harness.gateway,
    item,
    generated,
    callOptions(),
  );
  expect(first.scores).toEqual({ best: 1, mean: 0.5, distinctness: 0.75 });
  const single = await judgeSuggestions(
    harness.gateway,
    item,
    options("It opens at 14:00."),
    callOptions(),
  );
  expect(single.scores).toEqual({ best: 0.25, mean: 0.25, distinctness: 0 });
});

test("the judge runs through the gateway with the case, its notes and the options", async () => {
  const harness = createLlmHarness([
    () => json(textOutput({ scores: [5, 4, 4], distinctness: 4 })),
  ]);
  const judged = await judgeSuggestions(
    harness.gateway,
    item,
    generated,
    callOptions(),
  );
  expect(judged).toEqual({
    scores: { best: 1, mean: 2.5 / 3, distinctness: 0.75 },
    code: "ok",
    usage: expect.objectContaining({ known: true, costMicros: 20 }),
  });
  const body = (await harness.requests[0]!.json()) as {
    text: { format: { name: string } };
    input: { content: string }[];
  };
  expect(body.text.format.name).toBe("suggestion_scores_v1");
  expect(JSON.parse(body.input[1]!.content)).toEqual({
    ...item.input,
    notes: item.expect.notes,
    options: [
      "It opens at 14:00.",
      "14:00 on Wednesdays.",
      "From 14:00, want to go?",
    ],
  });
});

test("a case without options is not judged and scores zero", async () => {
  const harness = createLlmHarness([]);
  expect(
    await judgeSuggestions(
      harness.gateway,
      item,
      failure("invalid_output"),
      callOptions(),
    ),
  ).toEqual({
    scores: { best: 0, mean: 0, distinctness: 0 },
    code: "no_options",
    usage: undefined,
  });
  expect(harness.requests).toHaveLength(0);
});

test("a failed or mismatched judge answer scores zero and keeps its usage", async () => {
  const harness = createLlmHarness([
    () => status(400),
    () => json(textOutput({ scores: [5, 5], distinctness: 5 })),
    () => json(textOutput({ scores: [9, 5, 5], distinctness: 5 })),
  ]);
  const codes: string[] = [];
  for (let index = 0; index < 3; index++) {
    const judged = await judgeSuggestions(
      harness.gateway,
      item,
      generated,
      callOptions(),
    );
    expect(judged.scores).toEqual({ best: 0, mean: 0, distinctness: 0 });
    expect(judged.usage).toBeDefined();
    codes.push(judged.code);
  }
  expect(codes).toEqual([
    "judge_provider_error",
    "judge_count",
    "judge_invalid_output",
  ]);
});
