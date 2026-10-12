import type { LlmResult } from "@server/common/llm/result";

// Hand-made gateway results for grader tests.

const usage = {
  known: true,
  inputTokens: 100,
  outputTokens: 20,
  reasoningTokens: 0,
  cachedTokens: 0,
  costMicros: 20,
} as const;

export function ok<T>(value: T): LlmResult<T> {
  return { kind: "ok", value, usage };
}

export function failure<T>(
  kind: "refused" | "invalid_output" | "timeout",
): LlmResult<T> {
  return { kind, retryable: kind !== "refused", usage };
}

export function options(...texts: readonly string[]) {
  return ok({ options: texts.map((text: string) => ({ text })) });
}
