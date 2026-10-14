import { type } from "arktype";
import { MAX_SOURCE_STATUS_MESSAGES } from "../limits";
import { ChatKey } from "../primitives";
import { OpaqueId } from "../source";
import { Unauthenticated } from "./errors";

export const SourceStatusParams = type({ "+": "reject", chatKey: ChatKey });

/** One revision of one source message, named by ids only (target §5.2). */
const SourceRevision = type({
  "+": "reject",
  sourceMessageId: OpaqueId,
  revision: OpaqueId,
});

/** The revisions one status request asks about, at most `MAX_SOURCE_STATUS_MESSAGES`. */
export const SourceRevisions = SourceRevision.array()
  .atLeastLength(1)
  .atMostLength(MAX_SOURCE_STATUS_MESSAGES);

/**
 * `POST /v2/chats/{chatKey}/source-status`: the device holding the chat's
 * upload lock asks which of its candidate source messages the owner's tenant
 * already holds, before it plans them into windows (M3b). The request names
 * ids and revisions only, never content or digests of it.
 */
export const SourceStatusRequest = type({
  "+": "reject",
  messages: SourceRevisions,
});
export type SourceStatusRequest = typeof SourceStatusRequest.infer;

/**
 * `committed[i]` answers `messages[i]`: true when the owner's tenant holds
 * that revision (a commit listed it, or an edit report or delete recorded
 * it), so streaming it again would only repeat its extraction or be
 * refused. A tenant not provisioned yet holds none.
 */
export const SourceStatus = type({
  "+": "reject",
  kind: "'status'",
  committed: type("boolean[]").atMostLength(MAX_SOURCE_STATUS_MESSAGES),
});

/** `tenant_unavailable` comes with `Retry-After`. */
export const SourceStatusResult = SourceStatus.or({
  "+": "reject",
  kind: "'upload_lock_required'",
})
  .or({ "+": "reject", kind: "'tenant_unavailable'" })
  .or({ "+": "reject", kind: "'device_registration_required'" })
  .or(Unauthenticated);
export type SourceStatusResult = typeof SourceStatusResult.infer;

export const InvalidSourceStatusRequest = type({
  "+": "reject",
  kind: "'invalid_request'",
});
export type InvalidSourceStatusRequest =
  typeof InvalidSourceStatusRequest.infer;
