import { type } from "arktype";
import { ChatKey } from "../primitives";
import { OpaqueId } from "../source";
import { HexSha256 } from "../upload";
import { QuotaExhausted, Unauthenticated } from "./errors";
import { ORIGINAL_REVISION } from "./internal/commit";
import { JobId } from "./stream";

const Count = type("number.integer >= 0").atMost(Number.MAX_SAFE_INTEGER);

export const SourceChangeParams = type({ "+": "reject", chatKey: ChatKey });

/** The window an edit job re-extracts: the edited message's window with the edit event, as the device streams it. */
const EditWindow = type({
  "+": "reject",
  fromSeq: Count,
  throughSeq: Count,
  messageCount: Count,
}).narrow(
  (window) =>
    window.throughSeq >= window.fromSeq &&
    window.messageCount <= window.throughSeq - window.fromSeq + 1,
);

/**
 * `POST /v2/chats/{chatKey}/source-changes`: a content-free source change
 * from the device holding the chat's upload lock (target §4.3).
 *
 * - `edit`: `revision` is the message's new revision (never the original)
 *   and `revisionOrder` its order among the message's revisions (the
 *   original is 0, each edit higher than the one before); `digest` is the
 *   window digest (`WINDOW_DIGEST_DOMAIN`) of `window`, the events the
 *   device streams to the edit's worker.
 * - `delete_part`, `delete_message`: `revision` is the message's current
 *   revision as the device knows it (`original` when never edited); `digest`
 *   is the window digest of the one delete event, which never leaves the
 *   device. Nothing is streamed.
 */
export const RequestSourceChange = type({
  "+": "reject",
  sourceMessageId: OpaqueId,
  kind: "'edit' | 'delete_part' | 'delete_message'",
  revision: OpaqueId,
  digest: HexSha256,
  "revisionOrder?": type("number.integer > 0").atMost(Number.MAX_SAFE_INTEGER),
  "window?": EditWindow,
}).narrow((change) =>
  change.kind === "edit"
    ? change.window !== undefined &&
      change.revisionOrder !== undefined &&
      change.revision !== ORIGINAL_REVISION
    : change.window === undefined && change.revisionOrder === undefined,
);
export type RequestSourceChange = typeof RequestSourceChange.infer;

/**
 * `enqueued` is a new job and `existing` the job already enqueued for the
 * same change; an edit is then streamed through `jobId`, and a delete runs
 * without the device. An edit's invalidations apply before the answer
 * (M11), funded or not: `recorded` means no paid group the chat is assigned
 * to funds its re-extraction (C46), so nothing is streamed. `rejected`: the
 * edit is older than the message's current revision (`stale_revision`) or
 * the message was deleted (`parent_deleted`); nothing changed.
 * `quota_exhausted` (C134): the funding Space has no messages left this
 * period, so the re-extraction is not enqueued (the invalidations still
 * applied); it comes with `Retry-After` until the period ends.
 * `capacity_exhausted` (the edit's invalidations still applied) and
 * `tenant_unavailable` come with `Retry-After`.
 */
export const RequestSourceChangeResult = type({
  "+": "reject",
  kind: "'enqueued'",
  jobId: JobId,
})
  .or({ "+": "reject", kind: "'existing'", jobId: JobId })
  .or({ "+": "reject", kind: "'recorded'" })
  .or({
    "+": "reject",
    kind: "'rejected'",
    code: "'stale_revision' | 'parent_deleted'",
  })
  .or({ "+": "reject", kind: "'upload_lock_required'" })
  .or(QuotaExhausted)
  .or({ "+": "reject", kind: "'capacity_exhausted'" })
  .or({ "+": "reject", kind: "'tenant_unavailable'" })
  .or({ "+": "reject", kind: "'device_registration_required'" })
  .or(Unauthenticated);
export type RequestSourceChangeResult = typeof RequestSourceChangeResult.infer;

export const InvalidSourceChange = type({
  "+": "reject",
  kind: "'invalid_request'",
});
export type InvalidSourceChange = typeof InvalidSourceChange.infer;
