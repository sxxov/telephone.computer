import { type } from "arktype";
import { ChatKey } from "../../primitives";
import { OpaqueId } from "../../source";
import { QueryVector } from "./memory-context";

// `POST /internal/v2/jobs/{id}/group-search` (target §4.2): the worker sends
// the query embedding, never text, and gets the suggestion context for the
// job's group: the most relevant memories across its members' assigned chats
// and the job's own chat, quoted for the prompt, with coverage (P3-05).

const Count = type("number.integer >= 0").atMost(Number.MAX_SAFE_INTEGER);
const Positive = type("number.integer > 0").atMost(Number.MAX_SAFE_INTEGER);

/** The request has no text field: worker calls to the API never carry message text. */
export const GroupSearchRequest = type({
  "+": "reject",
  leaseGeneration: Positive,
  vector: QueryVector,
});
export type GroupSearchRequest = typeof GroupSearchRequest.infer;

// A memory's content is at most 8 KiB, and rendering escapes each character into at most five.
const MAX_RENDERED_MEMORY_LENGTH = 64 * 1024;

/**
 * One memory of the context and where it lives: a cache entry depends on
 * (owner, chat, memory). `memory` is its quoted, attributed element
 * (`<memory speaker=… time=…>`) as the prompt reads it, with role speaker labels.
 */
const SuggestionMemory = type({
  "+": "reject",
  id: OpaqueId,
  ownerTenantId: OpaqueId,
  chatKey: ChatKey,
  /** Cosine similarity to the query, in [-1, 1]. */
  score: "number",
  memory: type("string > 0").atMostLength(MAX_RENDERED_MEMORY_LENGTH),
});

/**
 * The context's memories, nearest first, within the suggestion context byte
 * budget, and how much of the group was searched: `owners` eligible owners,
 * `ownersSearched` of them ranked, `timedOut` ended by a deadline, the rest
 * failed; `truncated` when an owner's chats held more memories than its
 * search ranks exactly. `omitted` counts found memories the budget left out.
 * `accessEpoch` is the group access epoch the memories were authorized
 * under; `access_changed` means it moved during the search, so nothing is
 * returned and the job searches again.
 */
export const GroupSearchResult = type({
  "+": "reject",
  kind: "'found'",
  accessEpoch: Count,
  memories: SuggestionMemory.array(),
  omitted: Count,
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
