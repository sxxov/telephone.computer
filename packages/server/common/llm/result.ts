import { tokenCostMicros, type TokenCounts, type TokenModel } from "./costs";

type KnownUsage = {
  known: true;
  inputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  cachedTokens: number;
  costMicros: number;
};
// The provider may have billed the call, but its usage is unknown: callers keep
// the pre-dispatch reserved cost in the usage ledger until it is reconciled.
type UnknownUsage = { known: false; reservedCostMicros: number };
export type Usage = KnownUsage | UnknownUsage;

// `spend_limited`: OpenAI refused for the project's spend limit (C141). A retry does nothing until the limit is
// raised or its month turns, so the gateway never retries it and callers hold the work instead of failing it.
type FailureKind =
  | "refused"
  | "invalid_output"
  | "timeout"
  | "rate_limited"
  | "spend_limited"
  | "provider_error";

export type LlmResult<T> =
  | { kind: "ok"; value: T; usage: Usage }
  | { kind: FailureKind; retryable: boolean; usage: Usage };

// An outcome inside the gateway; `code` is a content-free reason for telemetry only.
export type Outcome<T> =
  | { kind: "ok"; value: T; usage: Usage }
  | { kind: FailureKind; retryable: boolean; usage: Usage; code: string };

export const NO_USAGE: r<KnownUsage> = {
  known: true,
  inputTokens: 0,
  outputTokens: 0,
  reasoningTokens: 0,
  cachedTokens: 0,
  costMicros: 0,
};

export function unknownUsage(reservedCostMicros: number): r<UnknownUsage> {
  return { known: false, reservedCostMicros };
}

export function tokenUsage(
  model: TokenModel,
  counts: r<TokenCounts> | undefined,
  reservedCostMicros: number,
): r<Usage> {
  if (counts === undefined) return unknownUsage(reservedCostMicros);
  return {
    known: true,
    inputTokens: counts.inputTokens,
    outputTokens: counts.outputTokens,
    reasoningTokens: counts.reasoningTokens,
    cachedTokens: counts.cachedTokens,
    costMicros: tokenCostMicros(model, counts),
  };
}

export function costOf(usage: r<Usage>): number {
  return usage.known ? usage.costMicros : usage.reservedCostMicros;
}

export function addUsage(left: r<Usage>, right: r<Usage>): r<Usage> {
  if (!left.known || !right.known)
    return unknownUsage(costOf(left) + costOf(right));
  return {
    known: true,
    inputTokens: left.inputTokens + right.inputTokens,
    outputTokens: left.outputTokens + right.outputTokens,
    reasoningTokens: left.reasoningTokens + right.reasoningTokens,
    cachedTokens: left.cachedTokens + right.cachedTokens,
    costMicros: left.costMicros + right.costMicros,
  };
}
