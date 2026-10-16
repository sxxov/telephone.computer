import type { createLogger } from "@server/common/platform/logger";
import {
  memoriesBySources,
  type SourceMemories,
  type SourceMemory,
} from "@server/common/tenant-db/queries/memory-sources";
import {
  readShared,
  type SharedReadContext,
  type SharedReadPolicy,
  type TenantRead,
} from "./shared-read";

/** The caller's limits (target section 12: libraries take them as parameters). */
export type BySourcesPolicy = SharedReadPolicy & {
  /** Memories listed (with their text) per message; `count` carries the rest. */
  memoriesPerSource: number;
};
export type BySourcesContext = {
  access: SharedReadContext["access"];
  /** Tenant DBs, read through the pool's cached read clients. */
  read: TenantRead;
  logger: r<ReturnType<typeof createLogger>>;
  policy: BySourcesPolicy;
};
export type BySources = {
  /** The caller, whose own memories are read first. */
  actor: string;
  /** Whether the caller's memory database is ready; before that it holds none. */
  ownReady: boolean;
  chatKey: string;
  sourceMessageIds: readonly string[];
  /** The caller's request: its own read ends with it. */
  signal: AbortSignal;
  /** The request's deadline, inside `signal`: members not read by then are counted as not read. */
  deadline: AbortSignal;
};
/** A memory citing a message, with the tenant that owns it. */
export type CitingMemory = SourceMemory & { tenantId: string };
export type BySourcesResult =
  | {
      kind: "sources";
      items: {
        sourceMessageId: string;
        count: number;
        memories: CitingMemory[];
      }[];
      coverage: {
        sharedMembers: number;
        sharedMembersRead: number;
        truncated: boolean;
      };
    }
  | { kind: "tenant_unavailable" };
type Found = r<ReadonlyMap<string, SourceMemories>>;
type Source = { tenantId: string; found: Found };

/** The caller's own memories citing the messages; null when their tenant did not answer. */
async function readOwn(
  context: r<BySourcesContext>,
  request: r<BySources>,
): Promise<Found | null> {
  if (!request.ownReady) return new Map();
  const read = await context.read(request.actor, request.signal, (db) =>
    memoriesBySources(db, {
      chatKeys: [request.chatKey],
      sourceMessageIds: request.sourceMessageIds,
      memoriesPerSource: context.policy.memoriesPerSource,
    }),
  );
  return read.kind === "ready" ? read.value : null;
}

/** One answer per message, in request order: the sources' counts added, their memories listed up to the limit. */
function merged(
  request: r<BySources>,
  sources: readonly r<Source>[],
  memoriesPerSource: number,
) {
  return request.sourceMessageIds.map((sourceMessageId) => {
    let count = 0;
    const memories: CitingMemory[] = [];
    for (const { tenantId, found } of sources) {
      const entry = found.get(sourceMessageId);
      if (entry === undefined) continue;
      count += entry.count;
      memories.push(
        ...entry.memories.map((memory) => ({ ...memory, tenantId })),
      );
    }
    return {
      sourceMessageId,
      count,
      memories: memories.slice(0, memoriesPerSource),
    };
  });
}

/**
 * The active memories citing each message of the caller's chat (P3-17): the
 * caller's own, then those of the members who share the same conversation
 * through a workspace both belong to, read under the access that lets the
 * group's search read them (C12, C17, C35). Each memory comes with its text
 * (P3-20); a message's own text never leaves a tenant. A slow or failed
 * member is counted in coverage, never a refusal; eligibility is read again
 * after the reads, and a member who stopped sharing meanwhile is dropped, so
 * no memory outlives the access that let it be read.
 */
export async function memoriesForSources(
  context: r<BySourcesContext>,
  request: r<BySources>,
): Promise<BySourcesResult> {
  const { policy } = context;
  const [own, shared] = await Promise.all([
    readOwn(context, request),
    readShared(
      {
        access: context.access,
        read: context.read,
        logger: context.logger,
        policy,
        event: "memory.sources",
      },
      {
        actor: request.actor,
        chatKey: request.chatKey,
        deadline: request.deadline,
      },
      (db, member) =>
        memoriesBySources(db, {
          chatKeys: member.chatKeys,
          sourceMessageIds: request.sourceMessageIds,
          memoriesPerSource: policy.memoriesPerSource,
        }),
    ),
  ]);
  if (own === null) return { kind: "tenant_unavailable" };
  return {
    kind: "sources",
    items: merged(
      request,
      [
        { tenantId: request.actor, found: own },
        ...shared.reads.map((read) => ({
          tenantId: read.member.tenantId,
          found: read.found,
        })),
      ],
      policy.memoriesPerSource,
    ),
    coverage: shared.coverage,
  };
}
