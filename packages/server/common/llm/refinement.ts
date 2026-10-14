import { type } from "arktype";

// The eval judge for refine_suggestion (P3-07, target §6.3): one score from 1
// (unusable) to 5 (send as written) for the revised draft.

const MIN_SCORE = 1;
const MAX_SCORE = 5;

export type RefinementScore = { score: number };

export const REFINEMENT_SCORE_SCHEMA = {
  type: "object",
  properties: {
    score: { type: "integer", minimum: MIN_SCORE, maximum: MAX_SCORE },
  },
  required: ["score"],
  additionalProperties: false,
} as const;

const ScoreOutput = type({
  "+": "reject",
  score: type("number.integer").atLeast(MIN_SCORE).atMost(MAX_SCORE),
});

export function parseRefinementScore(
  _text: string,
  decoded: unknown,
): RefinementScore | undefined {
  const parsed = ScoreOutput(decoded);
  return parsed instanceof type.errors ? undefined : parsed;
}
