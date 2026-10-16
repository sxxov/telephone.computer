import { type } from "arktype";
import { AUTH_NAME_MAX_LENGTH, GROUP_NAME_MAX_LENGTH } from "../limits";
import {
  CanonicalUtcInstant,
  MAX_MEMORY_SOURCE_REFS,
  MemoryContent,
} from "../memory";
import { ChatKey } from "../primitives";
import { OpaqueId, SourceNetwork } from "../source";

// How the app sees a memory across its own chats and the Spaces it belongs to (P3-20): the memory's text and
// history, whose it is, the chat it came from, and the Space that shares it. Citations carry source message ids
// and times only: the messages stay on their owner's device, and a citation reveals no one's conversation.

const Count = type("number.integer >= 0").atMost(Number.MAX_SAFE_INTEGER);

/** Whose memory it is: the caller's own, or another member's, shared through a Space they both belong to. */
export const MemoryOwner = type({ "+": "reject", kind: "'own'" }).or({
  "+": "reject",
  kind: "'member'",
  tenantId: OpaqueId,
  /** How the member is named: their profile name, or a stable fallback when they have none. */
  name: type("string > 0").atMostLength(AUTH_NAME_MAX_LENGTH),
});
export type MemoryOwner = typeof MemoryOwner.infer;

/** A Space that shares the memory's chat with the caller. */
const MemorySpace = type({
  "+": "reject",
  id: OpaqueId,
  name: type("string > 0").atMostLength(GROUP_NAME_MAX_LENGTH),
});

/**
 * How much of the Spaces a request read: `sharedMembers` members share chats with the caller, `sharedMembersRead`
 * of them were read within the deadline, and `truncated` says more exist than one request reads. The memories of
 * the rest are missing from the answer, never refused (C19).
 */
export const MemoryCoverage = type({
  "+": "reject",
  sharedMembers: Count,
  sharedMembersRead: Count,
  truncated: "boolean",
});
export type MemoryCoverage = typeof MemoryCoverage.infer;

/** A memory's text with whose it is and where it is shared: what the message popover shows. */
export const MemoryBrief = type({
  "+": "reject",
  id: OpaqueId,
  /** Derived memory text, never a raw message. */
  text: MemoryContent,
  owner: MemoryOwner,
  space: MemorySpace.or("null"),
});
export type MemoryBrief = typeof MemoryBrief.infer;

const InvalidationReason = type(
  "'source_deleted' | 'source_edited' | 'user_deleted'",
);

/**
 * One memory as Search and Sources show it. `status` is `active`; `superseded` by the memories in
 * `supersededBy`, with `replacedBy` the first replacement that is still active, text included; or `invalidated`
 * for `reasons` (C31, C33). `chat.key` is the caller's own chat key for the memory's conversation when the
 * caller has that chat, else null: the chat is then a conversation the caller only sees through a Space, and
 * `chat.network` is all the server knows of it (chat names stay on the device, C21).
 */
export const MemoryView = type({
  "+": "reject",
  id: OpaqueId,
  text: MemoryContent,
  sourceStartAt: CanonicalUtcInstant,
  sourceEndAt: CanonicalUtcInstant,
  status: "'active' | 'superseded' | 'invalidated'",
  supersededBy: OpaqueId.array(),
  replacedBy: type({ "+": "reject", id: OpaqueId, text: MemoryContent }).or(
    "null",
  ),
  reasons: InvalidationReason.array().atMostLength(3),
  owner: MemoryOwner,
  chat: type({
    "+": "reject",
    key: ChatKey.or("null"),
    network: SourceNetwork.or("null"),
  }),
  space: MemorySpace.or("null"),
  citations: type({
    "+": "reject",
    sourceMessageId: OpaqueId,
    sentAt: CanonicalUtcInstant,
  })
    .array()
    .atMostLength(MAX_MEMORY_SOURCE_REFS),
});
export type MemoryView = typeof MemoryView.infer;
