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
 * OpenAI refused the project's call for its spend limit (C141, C143), seen by this request or by the job it asks
 * about. The owner sets the limit at OpenAI; the API keeps no record of it, so every call asks OpenAI again.
 * Answered with 503 and `Retry-After` by a request whose own call to OpenAI was refused (the memory search's
 * embedding) and by the stream ticket of a job that OpenAI refused and that waits to run again. Accepted work is
 * never dropped: the job runs again after `resetsAt`, the time of its next try, and a raised limit or a new month
 * ends the refusal at that try.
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

/**
 * The refusal of new history work while a Space's history is paused (C134), answered with 409 and `Retry-After`
 * until the period ends: `auto` when history has used the import gift and its share of the period's messages and the
 * Space has not chosen to continue, `manual` when the member paused their own history. Live work is not affected,
 * and work already accepted finishes its current window. A continue or a resume, a renewal or an upgrade ends the
 * refusal sooner, and the member's change feed says so (`group_usage`, `group_entitlement`), so a device waits for
 * it without asking again. `resetsAt` is when the Space's period ends and automatic pausing starts over.
 */
export const HistoryPaused = type({
  "+": "reject",
  kind: "'history_paused'",
  reason: "'auto' | 'manual'",
  resetsAt: "string.date.iso",
});
export type HistoryPaused = typeof HistoryPaused.infer;
