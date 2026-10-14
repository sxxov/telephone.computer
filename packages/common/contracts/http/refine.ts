import { type } from "arktype";
import { ChatKey } from "../primitives";
import { OpaqueId } from "../source";
import { HexSha256 } from "../upload";
import { JobId } from "./stream";

// `POST /v2/suggestions/refine` (P3-07, target §4.2): the magic wand asks for
// a `refine` job that revises the caller's composer draft for one target. The
// request is content-free: the draft and the instruction go only to the job's
// worker, in a `draft` frame on the job's socket (ws/refine.ts).

/**
 * `chatKey` is the caller's chat where the composer is: it must show the
 * target (the target's canonical chat, C45), and the caller's device streams
 * the target from it. `draftRevision` is the composer draft's revision when
 * the wand was pressed; the job's `draft` frame and its `refined` answer
 * carry the same one, so a result for an older draft is discarded.
 */
export const RefineSuggestion = type({
  "+": "reject",
  groupId: OpaqueId,
  chatKey: ChatKey,
  targetKey: HexSha256,
  draftRevision: type("number.integer >= 0").atMost(Number.MAX_SAFE_INTEGER),
});
export type RefineSuggestion = typeof RefineSuggestion.infer;

/**
 * `enqueued`: the caller's device streams the job (`POST
 * /v2/jobs/{jobId}/stream-ticket`, then the job's socket); only that device
 * may. `not_authorized`: the caller is not a member of the active, entitled
 * group, or the chat is not assigned to it, or the target is in another
 * chat. `not_replyable`: no replyable target has this key. `unknown_chat`:
 * the caller has not registered the chat (`PUT /v2/chats`).
 * `capacity_exhausted` comes with `Retry-After`.
 */
export const RefineSuggestionResult = type({
  "+": "reject",
  kind: "'enqueued'",
  jobId: JobId,
})
  // One branch per kind, so a client reads a kind added later as `unsupported` (target §8).
  .or({ "+": "reject", kind: "'not_authorized'" })
  .or({ "+": "reject", kind: "'not_replyable'" })
  .or({ "+": "reject", kind: "'unknown_chat'" })
  .or({ "+": "reject", kind: "'device_registration_required'" })
  .or({ "+": "reject", kind: "'capacity_exhausted'" });
export type RefineSuggestionResult = typeof RefineSuggestionResult.infer;

export const InvalidRefineRequest = type({
  "+": "reject",
  kind: "'invalid_request'",
});
export type InvalidRefineRequest = typeof InvalidRefineRequest.infer;
