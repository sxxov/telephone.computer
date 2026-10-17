import { type } from "arktype";

export const InternalError = type({
  "+": "reject",
  kind: "'internal_error'",
  requestId: /^[A-Za-z0-9_.:\/-]{1,128}$/,
});
export type InternalError = typeof InternalError.infer;

export const Unauthenticated = type({
  "+": "reject",
  kind: "'unauthenticated'",
});
export type Unauthenticated = typeof Unauthenticated.infer;

/**
 * The refusal of new paid LLM work while the API's optional monthly budget
 * (`LLM_BUDGET_USD`) is spent: answered with 503 and `Retry-After` by the
 * routes that would start a worker job, and never for work already accepted.
 * `resetsAt` is when the next UTC month starts and the count begins again.
 */
export const LlmBudgetReached = type({
  "+": "reject",
  kind: "'llm_budget_reached'",
  resetsAt: "string.date.iso",
});
export type LlmBudgetReached = typeof LlmBudgetReached.infer;

/**
 * The refusal of new memorising work while a Space has no messages left (C134): the Space's monthly quota (and, for
 * history, its import gift) is spent. Answered with 429 and `Retry-After` by the routes that would start an ingest
 * job, and never for work already accepted. `resetsAt` is when the Space's billing period ends and its count begins
 * again; a renewal or an upgrade before then ends the refusal sooner, and the group's change feed says so
 * (`group_usage`, `group_entitlement`).
 */
export const QuotaExhausted = type({
  "+": "reject",
  kind: "'quota_exhausted'",
  resetsAt: "string.date.iso",
});
export type QuotaExhausted = typeof QuotaExhausted.infer;
