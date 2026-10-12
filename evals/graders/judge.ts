import type { createLlmGateway } from "@server/common/llm/gateway";
import type { LlmResult, Usage } from "@server/common/llm/result";
import type {
  SuggestionOptions,
  SuggestionScores,
} from "@server/common/llm/suggestions";
import type { SuggestionCase } from "./cases";

// LLM-judge rubric for generate_suggestion (target §6.3). The judge runs through the same
// gateway as the task, with its own prompt (prompts/judge_suggestions.md), and scores each
// option and the set's distinctness from 1 to 5; reports use 0..1.

type Judge = Pick<ReturnType<typeof createLlmGateway>, "callStructured">;
type JudgeCall = {
  tenantId: string;
  idempotencyKey: string;
  signal: AbortSignal;
};

type JudgeScores = { best: number; mean: number; distinctness: number };
type Judged = {
  // A case without options, or whose judge call failed, scores 0 so failures never raise a mean.
  scores: JudgeScores;
  code: string;
  usage: Usage | undefined;
};

const ZERO: r<JudgeScores> = { best: 0, mean: 0, distinctness: 0 };

function normalized(score: number): number {
  return (score - 1) / 4;
}

function judgeScores(value: r<SuggestionScores>): JudgeScores {
  const scores = value.scores.map(normalized);
  return {
    best: Math.max(...scores),
    mean:
      scores.reduce((sum: number, score: number) => sum + score, 0) /
      scores.length,
    distinctness: normalized(value.distinctness),
  };
}

export async function judgeSuggestions(
  judge: r<Judge>,
  item: r<SuggestionCase>,
  result: r<LlmResult<SuggestionOptions>>,
  call: r<JudgeCall>,
): Promise<Judged> {
  if (result.kind !== "ok")
    return { scores: ZERO, code: "no_options", usage: undefined };
  const options = result.value.options.map(
    (option: r<{ text: string }>) => option.text,
  );
  const judged = await judge.callStructured(
    "judge_suggestions",
    { ...item.input, notes: item.expect.notes, options },
    call,
  );
  if (judged.kind !== "ok")
    return { scores: ZERO, code: `judge_${judged.kind}`, usage: judged.usage };
  if (judged.value.scores.length !== options.length)
    return { scores: ZERO, code: "judge_count", usage: judged.usage };
  return { scores: judgeScores(judged.value), code: "ok", usage: judged.usage };
}
