/**
 * Why a job fails when a gateway call fails for a reason other than an unusable answer: `spend_limited` when
 * OpenAI refused for the project's spend limit (C141), which the API puts the job back for without counting a
 * failure (C143), and `llm_unavailable` for a provider that timed out, rate limited or failed.
 */
export type LlmFailureCode = "llm_unavailable" | "spend_limited";

export function llmFailureCode(kind: string): LlmFailureCode {
  return kind === "spend_limited" ? "spend_limited" : "llm_unavailable";
}
