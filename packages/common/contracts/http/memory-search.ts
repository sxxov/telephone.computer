import { ArkErrors, type } from "arktype";
import {
  MEMORY_PAGE_DEFAULT,
  MEMORY_PAGE_MAX,
  MEMORY_SEARCH_DEPTH_MAX,
  MEMORY_SEARCH_QUERY_MAX_LENGTH,
} from "../limits";
import { ChatKey } from "../primitives";
import { OpaqueId } from "../source";
import { LlmBudgetReached, Unauthenticated } from "./errors";
import { CURSOR_MAX_LENGTH, OwnerCursor, ParsedOwnerCursor } from "./memories";
import { MemoryCoverage, MemoryView } from "./memory-view";

// Memory search across the caller's chats and the memories shared with them through their Spaces (P3-20), and
// one memory read by id. A memory is shared only through a chat its owner assigned to an active Space both
// belong to (C12, C17, C35); sharing a memory never shares the messages it cites.

// A ranked search pages by rank: `r.<offset>`, at most the search's depth.
const RANK = /^r\.(0|[1-9]\d{0,3})$/;
const RankCursor = type("string").atMostLength(8).matching(RANK);

const PageLimit = type("string.numeric.parse").narrow(
  (value) => Number.isInteger(value) && value >= 1 && value <= MEMORY_PAGE_MAX,
);

/** A rank cursor's offset, or undefined when it reaches past the depth a search ranks. */
function rankOffset(text: string): number | undefined {
  const offset = Number(RANK.exec(text)![1]);
  return offset < MEMORY_SEARCH_DEPTH_MAX ? offset : undefined;
}

/**
 * A search page's cursor: a rank (typed search) or a position (newest). One morph reads both, since two
 * morphs over strings of overlapping shape make an indeterminate union.
 */
const ParsedCursor = type("string")
  .atMostLength(CURSOR_MAX_LENGTH)
  .pipe((text, context) => {
    if (RANK.test(text)) {
      const offset = rankOffset(text);
      return offset === undefined
        ? context.error("a rank cursor")
        : { kind: "rank" as const, offset };
    }
    const position = ParsedOwnerCursor(text);
    return position instanceof ArkErrors
      ? context.error("a memory search cursor")
      : { kind: "newest" as const, ...position };
  });

/**
 * `GET /v2/memories/search?q=&chatKey=&cursor=&limit=`. With `q`, the memories that best match what the person
 * typed, by meaning and by its words (C105), best first, in pages by rank. Without `q`, the newest memories by
 * when their evidence was sent, replaced ones included and invalidated ones not, in pages by position. `chatKey`
 * narrows both to one of the caller's chats and the same conversation as other members show it. A cursor is the
 * `next` the previous page gave, for the same `q` and `chatKey`.
 */
export const MemorySearchQuery = type({
  "+": "reject",
  "q?": type("string")
    .atLeastLength(1)
    .atMostLength(MEMORY_SEARCH_QUERY_MAX_LENGTH),
  "chatKey?": ChatKey,
  "cursor?": ParsedCursor,
  limit: PageLimit.default(String(MEMORY_PAGE_DEFAULT)),
});
export type MemorySearchQuery = typeof MemorySearchQuery.infer;

/**
 * One page of a search, or of the newest memories. `next` is null after the last page; a ranked search ends at
 * `MEMORY_SEARCH_DEPTH_MAX` memories. `coverage` says how many members share chats with the caller and how many
 * were read. A query with nothing to search for (only punctuation or symbols) finds nothing, and costs no
 * embedding; `search_unavailable` means the query could not be embedded just now, and the client may ask again;
 * `llm_budget_reached` (C143) means OpenAI refused the embedding for its spend limit, and the client asks again
 * after `Retry-After`.
 */
export const MemorySearchResult = type({
  "+": "reject",
  kind: "'memories'",
  items: MemoryView.array().atMostLength(MEMORY_PAGE_MAX),
  next: RankCursor.or(OwnerCursor).or("null"),
  coverage: MemoryCoverage,
})
  .or({ "+": "reject", kind: "'tenant_unavailable'" })
  .or({ "+": "reject", kind: "'search_unavailable'" })
  .or(LlmBudgetReached)
  .or(Unauthenticated);
export type MemorySearchResult = typeof MemorySearchResult.infer;

/** `GET /v2/memories/{memoryId}?owner=`: `owner` is the member whose memory it is, as a result named them; none reads the caller's own. */
export const MemoryByIdParams = type({ "+": "reject", memoryId: OpaqueId });
export const MemoryByIdQuery = type({ "+": "reject", "owner?": OpaqueId });

/**
 * One memory the caller may read: their own in any state, or another member's through a chat they assigned to an
 * active Space both belong to. Anything else, an owner that shares nothing with the caller included, is
 * `not_found`: no one learns another's ids by asking.
 */
export const MemoryByIdResult = type({
  "+": "reject",
  kind: "'memory'",
  memory: MemoryView,
})
  .or({ "+": "reject", kind: "'not_found'" })
  .or({ "+": "reject", kind: "'tenant_unavailable'" })
  .or(Unauthenticated);
export type MemoryByIdResult = typeof MemoryByIdResult.infer;
