import { type } from "arktype";
import {
  MAX_MEMORIES_BY_SOURCES_REFS,
  MEMORIES_PER_SOURCE_MAX,
} from "../limits";
import { ChatKey } from "../primitives";
import { OpaqueId } from "../source";
import { Unauthenticated } from "./errors";
import { MemoryBrief, MemoryCoverage } from "./memory-view";
import { JobId } from "./stream";

// What a person does with memories from the final UI (P3-17): see which
// memories cite the messages on screen, delete one memory, or clear a chat's
// memories. Memories stay immutable (C06, C33): a delete or clear invalidates
// them with the reason `user_deleted`, as a deleted source does, and the
// suggestions that cite them are dropped.

const Count = type("number.integer >= 0").atMost(Number.MAX_SAFE_INTEGER);

/**
 * `POST /v2/memories/by-sources`: the active memories citing each of these
 * messages of the caller's chat. Messages are named by their canonical
 * source message ids, as citations store them: never text.
 */
export const MemoriesBySourcesRequest = type({
  "+": "reject",
  chatKey: ChatKey,
  sourceMessageIds: OpaqueId.array()
    .atLeastLength(1)
    .atMostLength(MAX_MEMORIES_BY_SOURCES_REFS)
    .narrow((ids) => new Set(ids).size === ids.length),
});
export type MemoriesBySourcesRequest = typeof MemoriesBySourcesRequest.infer;

/**
 * `items[i]` answers `sourceMessageIds[i]`: `count` active memories cite the
 * message and `memories` lists the first `MEMORIES_PER_SOURCE_MAX` of them
 * with their text, owner and Space, as the message popover shows them
 * (P3-20). They are the caller's own memories and those of members who share
 * the same conversation through a workspace both belong to (C12, C17).
 * `coverage` says how many such members there are, how many were read within
 * the deadline, and whether more exist than one request reads; the rest are
 * missing from `count`, never refused.
 */
export const MemoriesBySourcesResult = type({
  "+": "reject",
  kind: "'sources'",
  items: type({
    "+": "reject",
    sourceMessageId: OpaqueId,
    count: Count,
    memories: MemoryBrief.array().atMostLength(MEMORIES_PER_SOURCE_MAX),
  })
    .array()
    .atMostLength(MAX_MEMORIES_BY_SOURCES_REFS),
  coverage: MemoryCoverage,
})
  .or({ "+": "reject", kind: "'tenant_unavailable'" })
  .or(Unauthenticated);
export type MemoriesBySourcesResult = typeof MemoriesBySourcesResult.infer;

/** `DELETE /v2/memories/{memoryId}`. */
export const DeleteMemoryParams = type({ "+": "reject", memoryId: OpaqueId });

/**
 * `deleted` is also the answer to a memory the caller already deleted. A
 * memory that is not the caller's own, or does not exist, is `not_found`:
 * only its owner may delete it, and no one learns another's ids by asking.
 */
export const DeleteMemoryResult = type({ "+": "reject", kind: "'deleted'" })
  .or({ "+": "reject", kind: "'not_found'" })
  .or({ "+": "reject", kind: "'tenant_unavailable'" })
  .or(Unauthenticated);
export type DeleteMemoryResult = typeof DeleteMemoryResult.infer;

/** `POST /v2/memories/clear`: invalidate every valid memory of one of the caller's chats. */
export const ClearChatMemoriesRequest = type({
  "+": "reject",
  chatKey: ChatKey,
});
export type ClearChatMemoriesRequest = typeof ClearChatMemoriesRequest.infer;

/**
 * The clear runs as a control job in bounded batches; `jobId` names it for
 * `ClearMemoriesStatusResult`. A clear already running for the chat is
 * `existing`. `not_found` is a chat the caller has not registered.
 */
export const ClearChatMemoriesResult = type({
  "+": "reject",
  kind: "'started'",
  jobId: JobId,
})
  .or({ "+": "reject", kind: "'existing'", jobId: JobId })
  .or({ "+": "reject", kind: "'not_found'" })
  .or({ "+": "reject", kind: "'capacity_exhausted'" })
  .or({ "+": "reject", kind: "'tenant_unavailable'" })
  .or(Unauthenticated);
export type ClearChatMemoriesResult = typeof ClearChatMemoriesResult.infer;

/** `GET /v2/memories/clear/{jobId}`. */
export const ClearMemoriesStatusParams = type({ "+": "reject", jobId: JobId });

/**
 * A clear's progress: `pending` while it is queued or between batches,
 * `done` once every memory it found is invalidated, `failed` when it gave up.
 * `clearedCount` never overstates; a crash between a batch and its
 * checkpoint leaves it short by that batch. `not_found` is a job that is not
 * the caller's clear.
 */
export const ClearMemoriesStatusResult = type({
  "+": "reject",
  kind: "'status'",
  state: "'pending' | 'done' | 'failed'",
  clearedCount: Count,
})
  .or({ "+": "reject", kind: "'not_found'" })
  .or(Unauthenticated);
export type ClearMemoriesStatusResult = typeof ClearMemoriesStatusResult.infer;
