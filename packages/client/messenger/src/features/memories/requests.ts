import {
  GroupMemoriesResult,
  MemorySearchResult,
  OwnerMemoriesResult,
  SharedAssignmentsResult,
} from "@common/contracts/http/memories";
import {
  GROUP_PAGE_DEFAULT,
  MEMORY_PAGE_DEFAULT,
} from "@common/contracts/limits";
import { ChatKey } from "@common/contracts/primitives";
import { OpaqueId } from "@common/contracts/source";
import type { Type } from "arktype";
import type { ApiClient, ApiRoute } from "../../api/client";
import { route } from "../../api/routes";
import { GroupSessionError } from "../groups/requests";
import { groupPath, searchParams } from "../groups/routes";

/** Why a memory is no longer used (C33). */
export type InvalidationReason =
  "source_deleted" | "source_edited" | "user_deleted";

/** One memory as the browser shows it: derived text, never a raw message (C31). */
export type MemoryItem = {
  readonly id: string;
  readonly text: string;
  readonly sourceStartAt: string;
  readonly sourceEndAt: string;
  readonly status: "active" | "superseded" | "invalidated";
  /** The memories that replaced a superseded one. */
  readonly supersededBy: readonly string[];
  readonly reasons: readonly InvalidationReason[];
  /** The messages it cites, by source message id and send time; never their text. */
  readonly citations: readonly Citation[];
};

/** One cited message, as the API names it: an id and when it was sent. */
export type Citation = {
  readonly sourceMessageId: string;
  readonly sentAt: string;
};

/**
 * One page of memories. A group page carries the access epoch it was read
 * under (an owner's own pages have none); `access_changed` restarts paging.
 */
export type MemoryPage =
  | {
      kind: "memories";
      accessEpoch: number | null;
      items: readonly MemoryItem[];
      next: string | null;
    }
  | { kind: "access_changed" | "not_authorized" | "not_found" | "unsupported" };

/** One chat or Select All a member shares with a group (C17). */
export type SharedAssignment = {
  readonly assignmentId: string;
  readonly memberTenantId: string;
  readonly mode: "chat" | "select_all";
  readonly assignedAt: number;
};

export type AssignmentsPage =
  | {
      kind: "assignments";
      accessEpoch: number;
      items: readonly SharedAssignment[];
      next: string | null;
    }
  | { kind: "access_changed" | "not_authorized" | "unsupported" };

type Listed = {
  id: string;
  text: string;
  sourceStartAt: string;
  sourceEndAt: string;
  status?: MemoryItem["status"];
  supersededBy?: readonly string[];
  reasons?: readonly InvalidationReason[];
  citations: readonly r<Citation>[];
};

/** Declared fields only (target §8); a search finds active memories. */
function item(memory: r<Listed>): MemoryItem {
  return {
    id: memory.id,
    text: memory.text,
    sourceStartAt: memory.sourceStartAt,
    sourceEndAt: memory.sourceEndAt,
    status: memory.status ?? "active",
    supersededBy: [...(memory.supersededBy ?? [])],
    reasons: [...(memory.reasons ?? [])],
    citations: memory.citations.map((citation: r<Citation>) => ({
      sourceMessageId: citation.sourceMessageId,
      sentAt: citation.sentAt,
    })),
  };
}

/** Calls a route; a kind a newer API added is `unsupported`. */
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

/** One page of the caller's memories of one chat, newest first (P3-05). */
export async function readOwnerMemories(
  client: ApiClient,
  chatKey: string,
  cursor: string | null,
  signal?: AbortSignal,
): Promise<MemoryPage> {
  const body = await read(
    client,
    route(
      "GET",
      `/v2/memories${searchParams({
        chatKey: ChatKey.assert(chatKey),
        limit: String(MEMORY_PAGE_DEFAULT),
        cursor: cursor ?? undefined,
      })}`,
      null,
      OwnerMemoriesResult,
    ),
    signal,
  );
  if (body.kind !== "memories") return { kind: "unsupported" };
  return {
    kind: "memories",
    accessEpoch: null,
    items: body.items.map(item),
    next: body.next,
  };
}

/** The caller's active memories of one chat that best match typed text (P3-05b). */
export async function searchMemories(
  client: ApiClient,
  chatKey: string,
  text: string,
  signal?: AbortSignal,
): Promise<readonly MemoryItem[] | null> {
  const body = await read(
    client,
    route(
      "GET",
      `/v2/memories/search${searchParams({
        q: text,
        chatKey: ChatKey.assert(chatKey),
        limit: String(MEMORY_PAGE_DEFAULT),
      })}`,
      null,
      MemorySearchResult,
    ),
    signal,
  );
  return body.kind === "memories" ? body.items.map(item) : null;
}

/** One page of the chats members share with a group, newest first. */
export async function readAssignments(
  client: ApiClient,
  groupId: string,
  cursor: string | null,
  signal?: AbortSignal,
): Promise<AssignmentsPage> {
  const body = await read(
    client,
    route(
      "GET",
      `${groupPath(groupId)}/assignments${searchParams({
        limit: String(GROUP_PAGE_DEFAULT),
        cursor: cursor ?? undefined,
      })}`,
      null,
      SharedAssignmentsResult,
    ),
    signal,
  );
  if (body.kind !== "assignments")
    return {
      kind: body.kind === "unauthenticated" ? "unsupported" : body.kind,
    };
  return {
    kind: "assignments",
    accessEpoch: body.accessEpoch,
    items: body.items.map((shared: r<SharedAssignment>) => ({
      assignmentId: shared.assignmentId,
      memberTenantId: shared.memberTenantId,
      mode: shared.mode,
      assignedAt: shared.assignedAt,
    })),
    next: body.next,
  };
}

/** One page of one shared assignment's memories, read under one access epoch (C17). */
export async function readGroupMemories(
  client: ApiClient,
  groupId: string,
  assignmentId: string,
  cursor: string | null,
  signal?: AbortSignal,
): Promise<MemoryPage> {
  const body = await read(
    client,
    route(
      "GET",
      `${groupPath(groupId)}/assignments/${encodeURIComponent(OpaqueId.assert(assignmentId))}/memories${searchParams(
        { limit: String(MEMORY_PAGE_DEFAULT), cursor: cursor ?? undefined },
      )}`,
      null,
      GroupMemoriesResult,
    ),
    signal,
  );
  switch (body.kind) {
    case "memories":
      return {
        kind: "memories",
        accessEpoch: body.accessEpoch,
        items: body.items.map(item),
        next: body.next,
      };
    case "access_changed":
    case "not_authorized":
    case "not_found":
    case "unsupported":
      return { kind: body.kind };
    case "tenant_unavailable":
    case "unauthenticated":
      return { kind: "unsupported" };
  }
}
