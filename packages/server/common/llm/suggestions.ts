import { SUGGESTION_OPTIONS } from "@common/contracts/limits";
import { type } from "arktype";

// generate_suggestion returns SUGGESTION_OPTIONS distinct options in one call (C104).
// Ported from legacy reply_suggestion_v1 (legacy/packages/suggest/src/openai-responses.ts),
// which returned one { text }.

// The legacy per-reply cap: longer text is malformed, not a reply.
const MAX_OPTION_LENGTH = 4_000;
// Judge scores run from 1 (unusable) to 5 (send as written).
const MIN_SCORE = 1;
const MAX_SCORE = 5;

export type SuggestionOptions = { options: { text: string }[] };
export type SuggestionScores = { scores: number[]; distinctness: number };

export const SUGGESTION_OPTIONS_SCHEMA = {
  type: "object",
  properties: {
    options: {
      type: "array",
      minItems: SUGGESTION_OPTIONS,
      maxItems: SUGGESTION_OPTIONS,
      items: {
        type: "object",
        properties: { text: { type: "string" } },
        required: ["text"],
        additionalProperties: false,
      },
    },
  },
  required: ["options"],
  additionalProperties: false,
} as const;

const OptionsOutput = type({
  "+": "reject",
  options: type({ "+": "reject", text: "string" })
    .array()
    .atMostLength(SUGGESTION_OPTIONS),
});

// Two options are the same reply when they match after case and whitespace folding.
export function foldSuggestionOption(text: string): string {
  return text.toLowerCase().replace(/\s+/gu, " ").trim();
}

// Keeps valid options in order and drops blank, oversized and repeated ones; never pads.
// Fewer than SUGGESTION_OPTIONS is still a result (the caller counts the shortfall).
export function parseSuggestionOptions(
  _text: string,
  decoded: unknown,
): SuggestionOptions | undefined {
  const parsed = OptionsOutput(decoded);
  if (parsed instanceof type.errors) return undefined;
  const seen = new Set<string>();
  const options: { text: string }[] = [];
  for (const option of parsed.options) {
    const text = option.text.trim();
    const folded = foldSuggestionOption(text);
    if (text.length === 0 || text.length > MAX_OPTION_LENGTH) continue;
    if (seen.has(folded)) continue;
    seen.add(folded);
    options.push({ text });
  }
  return options.length === 0 ? undefined : { options };
}

const Score = { type: "integer", minimum: MIN_SCORE, maximum: MAX_SCORE };

// The eval judge (evals/graders): one score per option plus one for the set.
export const SUGGESTION_SCORES_SCHEMA = {
  type: "object",
  properties: {
    scores: {
      type: "array",
      minItems: 1,
      maxItems: SUGGESTION_OPTIONS,
      items: Score,
    },
    distinctness: Score,
  },
  required: ["scores", "distinctness"],
  additionalProperties: false,
} as const;

const ScoreValue = type("number.integer").atLeast(MIN_SCORE).atMost(MAX_SCORE);
const ScoresOutput = type({
  "+": "reject",
  scores: ScoreValue.array().atLeastLength(1).atMostLength(SUGGESTION_OPTIONS),
  distinctness: ScoreValue,
});

export function parseSuggestionScores(
  _text: string,
  decoded: unknown,
): SuggestionScores | undefined {
  const parsed = ScoresOutput(decoded);
  return parsed instanceof type.errors ? undefined : parsed;
}
