import { type } from "arktype";
import { ChatKey } from "../../primitives";
import { OpaqueId } from "../../source";
import { ContextMemory, QueryVector } from "./memory-context";

// `POST /internal/v2/jobs/{id}/group-search` (target §4.2): the worker sends
// the query embedding, never text, and gets the job's group's most relevant
// memories across its members' assigned chats, with coverage.

const Count = type("number.integer >= 0").atMost(Number.MAX_SAFE_INTEGER);
const Positive = type("number.integer > 0").atMost(Number.MAX_SAFE_INTEGER);

/** The request has no text field: worker calls to the API never carry message text. */
export const GroupSearchRequest = type({
  "+": "reject",
  leaseGeneration: Positive,
  vector: QueryVector,
});
export type GroupSearchRequest = typeof GroupSearchRequest.infer;

/** A shared memory and where it lives: a cache entry depends on (owner, chat, memory). */
const GroupMemory = ContextMemory.merge({
  "+": "reject",
  ownerTenantId: OpaqueId,
  chatKey: ChatKey,
});

/**
 * The top memories, nearest first, and how much of the group was searched:
 * `owners` eligible owners, `ownersSearched` of them ranked, `timedOut` ended
 * by a deadline, the rest failed; `truncated` when an owner's chats held more
 * memories than its search ranks exactly. `accessEpoch` is the group access
 * epoch the memories were authorized under; `access_changed` means it moved
 * during the search, so nothing is returned and the job searches again.
 */
export const GroupSearchResult = type({
  "+": "reject",
  kind: "'found'",
  accessEpoch: Count,
  memories: GroupMemory.array(),
  coverage: {
    "+": "reject",
    owners: Count,
    ownersSearched: Count,
    timedOut: Count,
    truncated: "boolean",
  },
})
  .or({ "+": "reject", kind: "'access_changed'" })
  .or({ "+": "reject", kind: "'lost'" })
  .or({ "+": "reject", kind: "'not_authorized'" });
export type GroupSearchResult = typeof GroupSearchResult.infer;
