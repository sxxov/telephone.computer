import {
  MemoryByIdResult,
  MemorySearchResult,
} from "@common/contracts/http/memory-search";
import {
  MEMORY_PAGE_DEFAULT,
  MEMORY_SEARCH_QUERY_MAX_LENGTH,
} from "@common/contracts/limits";
import { ChatKey } from "@common/contracts/primitives";
import { OpaqueId } from "@common/contracts/source";
import type { Type } from "arktype";
import type { ApiClient, ApiRoute } from "../../api/client";
import { route } from "../../api/routes";
import { GroupSessionError } from "../groups/requests";
import { searchParams } from "../groups/routes";
import { foundMemory, type FoundMemory } from "./found";

// Search across the person's chats and Spaces, and one memory by id (P3-20). The server reads everything the
// person may read in one request; the app only asks and shows what it was told, with how much was read.

/**
 * One page of memories. `partial` says other members' memories were not all read (a slow member, or more
 * members than one request reads): what is here is never wrong, only possibly short. `unavailable` is a
 * search or read that could not run just now, which the person may ask again.
 */
export type FoundPage =
  | {
      kind: "memories";
      items: readonly FoundMemory[];
      next: string | null;
      partial: boolean;
    }
  | { kind: "unavailable" | "unsupported" };

export type MemoryRead =
  | { kind: "memory"; memory: FoundMemory }
  | { kind: "not_found" | "unavailable" | "unsupported" };

/** What a page asks for: the typed text (none lists the newest), one chat to scope to, and where to read on. */
export type FoundRequest = {
  readonly text: string;
  readonly chatKey: string | null;
  readonly cursor: string | null;
};

/** Calls a route; a kind a newer API added is `unsupported`, a session that ended throws. */
async function read<Res extends Type>(
  client: ApiClient,
  path: ApiRoute<unknown, Res>,
  signal?: AbortSignal,
): Promise<Res["infer"] | { kind: "unsupported" }> {
  const result = await client.call(path, undefined, signal);
  if (result.kind === "unsupported") return { kind: "unsupported" };
  if (result.kind !== "response") throw new GroupSessionError(result.kind);
  return result.body;
}

/**
 * The most of the typed text one search reads: the server refuses a longer query as `invalid_request`, which no
 * response contract states, so the app would show "could not be read" for it however often the person tried
 * again (AP-03: a limit bounds one unit of work, it never refuses it). A longer text searches by its beginning,
 * cut before a split surrogate pair; the limit counts UTF-16 units, as the server's does.
 */
function boundedSearchText(text: string): string {
  if (text.length <= MEMORY_SEARCH_QUERY_MAX_LENGTH) return text;
  const cut = text.slice(0, MEMORY_SEARCH_QUERY_MAX_LENGTH);
  const last = cut.charCodeAt(cut.length - 1);
  return last >= 0xd800 && last <= 0xdbff ? cut.slice(0, -1) : cut;
}

/**
 * One page of the memories that best match typed text across the person's chats and Spaces, best first; or,
 * with no text, the newest. The server embeds the query once per page.
 */
export async function searchMemories(
  client: ApiClient,
  request: r<FoundRequest>,
  signal?: AbortSignal,
): Promise<FoundPage> {
  const body = await read(
    client,
    route(
      "GET",
      `/v2/memories/search${searchParams({
        q: request.text === "" ? undefined : boundedSearchText(request.text),
        chatKey:
          request.chatKey === null
            ? undefined
            : ChatKey.assert(request.chatKey),
        cursor: request.cursor ?? undefined,
        limit: String(MEMORY_PAGE_DEFAULT),
      })}`,
      null,
      MemorySearchResult,
    ),
    signal,
  );
  if (body.kind === "memories")
    return {
      kind: "memories",
      items: body.items.map(foundMemory),
      next: body.next,
      partial:
        body.coverage.truncated ||
        body.coverage.sharedMembersRead < body.coverage.sharedMembers,
    };
  return {
    kind:
      body.kind === "tenant_unavailable" ||
      body.kind === "search_unavailable" ||
      body.kind === "llm_budget_reached"
        ? "unavailable"
        : "unsupported",
  };
}

/**
 * One memory by id, with its citations: the person's own, or another member's when `owner` names them (the
 * `owner` a search result carried). A memory the person may not read is `not_found`, like one that is gone.
 */
export async function readMemory(
  client: ApiClient,
  memoryId: string,
  owner: string | null,
  signal?: AbortSignal,
): Promise<MemoryRead> {
  const body = await read(
    client,
    route(
      "GET",
      `/v2/memories/${encodeURIComponent(OpaqueId.assert(memoryId))}${
        owner === null ? "" : searchParams({ owner: OpaqueId.assert(owner) })
      }`,
      null,
      MemoryByIdResult,
    ),
    signal,
  );
  switch (body.kind) {
    case "memory":
      return { kind: "memory", memory: foundMemory(body.memory) };
    case "not_found":
    case "unsupported":
      return { kind: body.kind };
    case "tenant_unavailable":
    case "unauthenticated":
      return { kind: "unavailable" };
  }
}
