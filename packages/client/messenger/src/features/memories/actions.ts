import {
  ClearChatMemoriesRequest,
  ClearChatMemoriesResult,
  ClearMemoriesStatusResult,
  DeleteMemoryResult,
  MemoriesBySourcesRequest,
  MemoriesBySourcesResult,
} from "@common/contracts/http/memory-actions";
import { MAX_MEMORIES_BY_SOURCES_REFS } from "@common/contracts/limits";
import { ChatKey } from "@common/contracts/primitives";
import { OpaqueId } from "@common/contracts/source";
import type { Type } from "arktype";
import type { ApiClient, ApiRoute } from "../../api/client";
import { route } from "../../api/routes";
import { GroupSessionError } from "../groups/requests";
import { foundOwner, type FoundOwner } from "./found";

// What a person does with memories (P3-17): see which memories cite the
// messages on screen, delete one, or clear a chat's. The server owns the
// rules; these read its answers and refresh what the app cached.

/** A memory citing a message as the popover shows it: its text, whose it is, and the Space that shares it. */
export type MemoryBrief = {
  readonly id: string;
  readonly text: string;
  readonly owner: FoundOwner;
  readonly spaceName: string | null;
};

/**
 * The valid memories citing one message: how many, and the first few with their text, owner and Space
 * (`memoryIds` are their ids).
 */
export type MessageMemories = {
  readonly count: number;
  readonly memoryIds: readonly string[];
  readonly memories: readonly MemoryBrief[];
};

/**
 * The memories of some messages of one chat. `partial` says other members'
 * memories were not all read (a slow member, or more than one request reads):
 * the counts are never too high, only possibly short.
 */
export type SourcesRead =
  | {
      kind: "sources";
      byMessage: ReadonlyMap<string, MessageMemories>;
      partial: boolean;
    }
  | { kind: "unavailable" | "unsupported" };

export type DeleteOutcome = "deleted" | "not_found" | "unavailable";

export type ClearStarted =
  | { kind: "started" | "existing"; jobId: string }
  | {
      kind: "not_found" | "capacity_exhausted" | "unavailable" | "unsupported";
    };

/** How far a clear got: `pending` until its last batch, then `done`, or `failed`. */
export type ClearProgress =
  | {
      kind: "status";
      state: "pending" | "done" | "failed";
      clearedCount: number;
    }
  | { kind: "not_found" | "unsupported" };

/** Calls a route; a kind a newer API added is `unsupported`, a session that ended throws. */
async function exchange<Req, Res extends Type>(
  client: ApiClient,
  endpoint: ApiRoute<Req, Res>,
  body: unknown,
  signal?: AbortSignal,
): Promise<Res["infer"] | { kind: "unsupported" }> {
  const result = await client.call(endpoint, body, signal);
  if (result.kind === "unsupported") return { kind: "unsupported" };
  if (result.kind !== "response") throw new GroupSessionError(result.kind);
  return result.body;
}

/** The ids as requests carry them: each once, in order, in requests of the most the API reads. */
export function sourceChunks(ids: readonly string[]): string[][] {
  const unique = [...new Set(ids)];
  const chunks: string[][] = [];
  for (
    let start = 0;
    start < unique.length;
    start += MAX_MEMORIES_BY_SOURCES_REFS
  )
    chunks.push(unique.slice(start, start + MAX_MEMORIES_BY_SOURCES_REFS));
  return chunks;
}

/** The valid memories citing each of these messages (at most one request's worth) of the caller's chat. */
export async function readMemoriesBySources(
  client: ApiClient,
  chatKey: string,
  sourceMessageIds: readonly string[],
  signal?: AbortSignal,
): Promise<SourcesRead> {
  if (sourceMessageIds.length === 0)
    return { kind: "sources", byMessage: new Map(), partial: false };
  const body = await exchange(
    client,
    route(
      "POST",
      "/v2/memories/by-sources",
      MemoriesBySourcesRequest,
      MemoriesBySourcesResult,
    ),
    {
      chatKey: ChatKey.assert(chatKey),
      sourceMessageIds: sourceMessageIds.map((id) => OpaqueId.assert(id)),
    },
    signal,
  );
  if (body.kind === "tenant_unavailable") return { kind: "unavailable" };
  if (body.kind !== "sources") return { kind: "unsupported" };
  return {
    kind: "sources",
    byMessage: new Map(
      body.items.map((entry): [string, MessageMemories] => {
        const memories = entry.memories.map((memory): MemoryBrief => ({
          id: memory.id,
          text: memory.text,
          owner: foundOwner(memory.owner),
          spaceName: memory.space === null ? null : memory.space.name,
        }));
        return [
          entry.sourceMessageId,
          {
            count: entry.count,
            memoryIds: memories.map((memory) => memory.id),
            memories,
          },
        ];
      }),
    ),
    partial:
      body.coverage.truncated ||
      body.coverage.sharedMembersRead < body.coverage.sharedMembers,
  };
}

/** Deletes one of the caller's own memories; `not_found` is one that is not theirs or no longer exists. */
export async function deleteMemory(
  client: ApiClient,
  memoryId: string,
  signal?: AbortSignal,
): Promise<DeleteOutcome> {
  const body = await exchange(
    client,
    route(
      "DELETE",
      `/v2/memories/${encodeURIComponent(OpaqueId.assert(memoryId))}`,
      null,
      DeleteMemoryResult,
    ),
    undefined,
    signal,
  );
  if (body.kind === "deleted" || body.kind === "not_found") return body.kind;
  return "unavailable";
}

/** Starts clearing every valid memory of one of the caller's chats; it runs on the server in batches. */
export async function clearChatMemories(
  client: ApiClient,
  chatKey: string,
  signal?: AbortSignal,
): Promise<ClearStarted> {
  const body = await exchange(
    client,
    route(
      "POST",
      "/v2/memories/clear",
      ClearChatMemoriesRequest,
      ClearChatMemoriesResult,
    ),
    { chatKey: ChatKey.assert(chatKey) },
    signal,
  );
  switch (body.kind) {
    case "started":
    case "existing":
      return { kind: body.kind, jobId: body.jobId };
    case "tenant_unavailable":
      return { kind: "unavailable" };
    case "not_found":
    case "capacity_exhausted":
    case "unsupported":
      return { kind: body.kind };
    case "unauthenticated":
      return { kind: "unsupported" };
  }
}

/** How far one of the caller's clears got. */
export async function readClearProgress(
  client: ApiClient,
  jobId: string,
  signal?: AbortSignal,
): Promise<ClearProgress> {
  const body = await exchange(
    client,
    route(
      "GET",
      `/v2/memories/clear/${encodeURIComponent(OpaqueId.assert(jobId))}`,
      null,
      ClearMemoriesStatusResult,
    ),
    undefined,
    signal,
  );
  if (body.kind === "status")
    return {
      kind: "status",
      state: body.state,
      clearedCount: body.clearedCount,
    };
  return { kind: body.kind === "not_found" ? "not_found" : "unsupported" };
}

/**
 * The reads of a list of messages' memories, which `sourceChunks` split, as
 * one answer: each message's memories, whether any read was `partial`, and
 * whether a read was unavailable (its messages then have no entry).
 */
export function combineSources(
  reads: readonly (r<SourcesRead> | undefined)[],
): {
  readonly byMessage: ReadonlyMap<string, MessageMemories>;
  readonly partial: boolean;
  readonly unavailable: boolean;
} {
  const byMessage = new Map<string, MessageMemories>();
  let partial = false;
  let unavailable = false;
  for (const read of reads) {
    if (read === undefined) continue;
    if (read.kind !== "sources") {
      unavailable = true;
      continue;
    }
    partial ||= read.partial;
    for (const [message, memories] of read.byMessage)
      byMessage.set(message, memories);
  }
  return { byMessage, partial, unavailable };
}
