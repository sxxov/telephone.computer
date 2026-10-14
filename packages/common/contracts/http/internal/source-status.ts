import { type } from "arktype";
import { SourceRevisions, SourceStatus } from "../source-status";

// `POST /internal/v2/jobs/{id}/source-status` (M3b): before any model call, a
// window or history job asks which of its window's source messages the
// owner's tenant already holds; a window of only those completes without one.

const Positive = type("number.integer > 0").atMost(Number.MAX_SAFE_INTEGER);

/** The window's messages at their current revisions: ids only, never text. */
export const JobSourceStatusRequest = type({
  "+": "reject",
  leaseGeneration: Positive,
  messages: SourceRevisions,
});
export type JobSourceStatusRequest = typeof JobSourceStatusRequest.infer;

/** `status` answers each message in order; `not_authorized`: the job processes no chat's windows. */
export const JobSourceStatusResult = SourceStatus.or({
  "+": "reject",
  kind: "'lost'",
}).or({ "+": "reject", kind: "'not_authorized'" });
export type JobSourceStatusResult = typeof JobSourceStatusResult.infer;
