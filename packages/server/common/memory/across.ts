import type { SharedMember } from "@server/common/control-db/queries/memory-actions";
import type { createLogger } from "@server/common/platform/logger";
import type { TenantSchema } from "@server/common/tenant-db/schema";
import type { Kysely } from "kysely";
import {
  memoryById,
  memoryPage,
  replacementsOf,
  type BrowsedMemory,
  type ChatScope,
  type MemoryPosition,
  type Replacement,
} from "./browse";
import {
  searchOwnerMemories,
  type OwnerSearchPolicy,
  type OwnerSearchResult,
} from "./search-owner";
import {
  readShared,
  type SharedReadContext,
  type SharedReadPolicy,
  type TenantRead,
} from "./shared-read";

// Memories across everything the caller may read (P3-20): their own database, over every chat or one, and the
// databases of the members who share chats with them through active Spaces, over the chats those members
// assigned. Each tenant is read once, bounded and fenced like every shared read (see `shared-read.ts`).

/** The caller's limits (target section 12: libraries take them as parameters). */
type AcrossPolicy = SharedReadPolicy & {
  /** How each tenant ranks its chats. */
  owner: OwnerSearchPolicy;
  /** A ranked search reaches this many memories at most. */
  depthMax: number;
};
export type AcrossContext = {
  access: SharedReadContext["access"];
  read: TenantRead;
  logger: r<ReturnType<typeof createLogger>>;
  policy: AcrossPolicy;
};
/** One memory as a tenant holds it, with the tenant that owns it. */
export type FoundMemory = {
  tenantId: string;
  id: string;
  chatKey: string;
  text: string;
  sourceStartAt: string;
  sourceEndAt: string;
  /** When it was committed; null for a ranked hit, which pages by rank. */
  recordedAt: number | null;
  status: BrowsedMemory["status"];
  supersededBy: string[];
  reasons: BrowsedMemory["reasons"];
  /** The first replacement that is still active, for a replaced memory. */
  replacedBy: Replacement | null;
  citations: { sourceMessageId: string; sentAt: string }[];
};
type Coverage = {
  sharedMembers: number;
  sharedMembersRead: number;
  truncated: boolean;
};
/** Who asks and what they may read, shared by every read here. */
export type AcrossScope = {
  actor: string;
  /** Whether the caller's own memory database is ready; before that it holds none. */
  ownReady: boolean;
  /** One of the caller's chats, and the same conversation as other members show it; none reads everything. */
  chatKey: string | null;
  /** The caller's request: their own read ends with it. */
  signal: AbortSignal;
  /** The request's deadline, inside `signal`: members not read by then are counted as not read. */
  deadline: AbortSignal;
};
type Unavailable = { kind: "tenant_unavailable" };
type Read<T> =
  | {
      kind: "read";
      own: T | null;
      shared: { member: r<SharedMember>; found: T }[];
      coverage: Coverage;
    }
  | Unavailable;

/** `work` on the caller's own database and on each sharing member's, at once. */
async function readEverywhere<T>(
  context: r<AcrossContext>,
  scope: r<AcrossScope>,
  work: (db: Kysely<TenantSchema>, chats: ChatScope) => Promise<T>,
): Promise<Read<T>> {
  const own = async () => {
    if (!scope.ownReady) return null;
    const chats = scope.chatKey === null ? "all" : [scope.chatKey];
    const read = await context.read(scope.actor, scope.signal, (db) =>
      work(db, chats),
    );
    return read.kind === "ready" ? read.value : undefined;
  };
  const [mine, shared] = await Promise.all([
    own(),
    readShared(
      {
        access: context.access,
        read: context.read,
        logger: context.logger,
        policy: context.policy,
        event: "memory.across",
      },
      { actor: scope.actor, chatKey: scope.chatKey, deadline: scope.deadline },
      (db, member) => work(db, member.chatKeys),
    ),
  ]);
  if (mine === undefined) return { kind: "tenant_unavailable" };
  return {
    kind: "read",
    own: mine,
    shared: shared.reads.map((read) => ({
      member: read.member,
      found: read.found,
    })),
    coverage: shared.coverage,
  };
}

function ranked(tenantId: string, hit: r<OwnerSearchResult["hits"][number]>) {
  return {
    memory: {
      tenantId,
      id: hit.id,
      chatKey: hit.chatKey,
      text: hit.content,
      sourceStartAt: hit.sourceStartAt,
      sourceEndAt: hit.sourceEndAt,
      recordedAt: null,
      status: "active" as const,
      supersededBy: [],
      reasons: [],
      replacedBy: null,
      citations: hit.citations.map((citation) => ({
        sourceMessageId: citation.sourceMessageId,
        sentAt: citation.sentAt,
      })),
    } satisfies FoundMemory,
    score: hit.score,
  };
}

export type AcrossSearch = AcrossScope & {
  /** The query embedding as `F32_BLOB` bytes, the model it comes from, and the text the person typed. */
  vector: Uint8Array;
  model: string;
  text: string;
  /** The page's first rank, and how many memories it holds. */
  offset: number;
  limit: number;
};
export type AcrossFound = {
  kind: "found";
  items: FoundMemory[];
  /** Where the next page starts (rank for a search, position for the newest); null after the last. */
  next: number | MemoryPosition | null;
  coverage: Coverage;
};

/**
 * The best matches of the typed text, by rank: each tenant ranks its own
 * chats and returns its best `depthMax`, and the best of all of them by score
 * are paged, so every page of a search reads the same ranking. Scores are the tenants' own, so
 * they interleave tenants by rank more than they compare memories across
 * them; ties go to the tenant, then the memory id, so a page reads the same
 * order again.
 */
export async function searchAcross(
  context: r<AcrossContext>,
  search: r<AcrossSearch>,
): Promise<AcrossFound | Unavailable> {
  const { depthMax, owner } = context.policy;
  const end = Math.min(search.offset + search.limit, depthMax);
  const read = await readEverywhere(context, search, (db, chats) =>
    searchOwnerMemories(
      db,
      {
        chatKeys: chats,
        vector: search.vector,
        model: search.model,
        // The same depth for every page, so each page reads one ranking: a ranking's fused scores
        // depend on how deep each of its two lists reaches.
        k: depthMax,
        text: search.text,
      },
      owner,
    ),
  );
  if (read.kind !== "read") return read;
  const hits = [
    ...(read.own === null
      ? []
      : read.own.hits.map((hit) => ranked(search.actor, hit))),
    ...read.shared.flatMap(({ member, found }) =>
      found.hits.map((hit) => ranked(member.tenantId, hit)),
    ),
  ].sort(
    (a, b) =>
      b.score - a.score ||
      a.memory.tenantId.localeCompare(b.memory.tenantId) ||
      a.memory.id.localeCompare(b.memory.id),
  );
  return {
    kind: "found",
    items: hits.slice(search.offset, end).map((hit) => hit.memory),
    next: hits.length > end && end < depthMax ? end : null,
    coverage: read.coverage,
  };
}

export type AcrossNewest = AcrossScope & {
  /** The page starts after this memory; the first page has none. */
  after?: MemoryPosition;
  limit: number;
};

function listed(
  tenantId: string,
  memory: r<BrowsedMemory>,
  replacements: ReadonlyMap<string, Replacement>,
): FoundMemory {
  return {
    tenantId,
    id: memory.id,
    chatKey: memory.chatKey,
    text: memory.content,
    sourceStartAt: memory.sourceStartAt,
    sourceEndAt: memory.sourceEndAt,
    recordedAt: memory.recordedAt,
    status: memory.status,
    supersededBy: [...memory.supersededBy],
    reasons: [...memory.reasons],
    replacedBy: replacements.get(memory.id) ?? null,
    citations: memory.citations.map((citation) => ({
      sourceMessageId: citation.sourceMessageId,
      sentAt: citation.sentAt,
    })),
  };
}

/** Newest first: the order of `memoryPage`, across tenants. */
function newerFirst(a: r<FoundMemory>, b: r<FoundMemory>): number {
  return (
    b.sourceStartAt.localeCompare(a.sourceStartAt) ||
    (b.recordedAt ?? 0) - (a.recordedAt ?? 0) ||
    b.id.localeCompare(a.id)
  );
}

/**
 * The newest memories by when their evidence was sent, replaced ones
 * included and invalidated ones not: each tenant pages its chats from the
 * position and the newest `limit` of all of them are merged. A tenant's
 * replaced memories come with the text of their replacement.
 */
export async function newestAcross(
  context: r<AcrossContext>,
  request: r<AcrossNewest>,
): Promise<AcrossFound | Unavailable> {
  const { after, limit } = request;
  const read = await readEverywhere(context, request, async (db, chats) => {
    const page = await memoryPage(db, {
      chatKeys: chats,
      ...(after === undefined ? {} : { after }),
      limit,
      current: true,
    });
    const replaced = await replacementsOf(
      db,
      page.items
        .filter((memory) => memory.status === "superseded")
        .map((memory) => memory.id),
      chats,
    );
    return { memories: page.items, more: page.next !== null, replaced };
  });
  if (read.kind !== "read") return read;
  const pages = [
    ...(read.own === null
      ? []
      : [{ tenantId: request.actor, found: read.own }]),
    ...read.shared.map(({ member, found }) => ({
      tenantId: member.tenantId,
      found,
    })),
  ];
  const merged = pages
    .flatMap(({ tenantId, found }) =>
      found.memories.map((memory) => listed(tenantId, memory, found.replaced)),
    )
    .sort(newerFirst);
  const items = merged.slice(0, limit);
  const last = items.at(-1);
  const more = merged.length > limit || pages.some(({ found }) => found.more);
  return {
    kind: "found",
    items,
    next:
      more && last !== undefined && last.recordedAt !== null
        ? {
            sourceStartAt: last.sourceStartAt,
            recordedAt: last.recordedAt,
            id: last.id,
          }
        : null,
    coverage: read.coverage,
  };
}

export type AcrossOne = {
  actor: string;
  ownReady: boolean;
  memoryId: string;
  /** The member whose memory it is; none reads the caller's own. */
  owner: string | null;
  signal: AbortSignal;
  deadline: AbortSignal;
};

/**
 * One memory in any state, found where its owner keeps it: the caller's own
 * database, or the named member's over the chats they share with the caller.
 * A memory the caller may not read is the same `not_found` as one that does
 * not exist.
 */
export async function memoryAcross(
  context: r<AcrossContext>,
  request: r<AcrossOne>,
): Promise<
  | { kind: "memory"; memory: FoundMemory }
  | { kind: "not_found" | "tenant_unavailable" }
> {
  const { actor, memoryId, owner } = request;
  const tenantId = owner ?? actor;
  const find = async (db: Kysely<TenantSchema>, chats: ChatScope) => {
    const memory = await memoryById(db, { id: memoryId, chatKeys: chats });
    if (memory === null) return null;
    const replaced = await replacementsOf(
      db,
      memory.status === "superseded" ? [memory.id] : [],
      chats,
    );
    return listed(tenantId, memory, replaced);
  };
  if (tenantId === actor) {
    if (!request.ownReady) return { kind: "not_found" };
    const read = await context.read(actor, request.signal, (db) =>
      find(db, "all"),
    );
    if (read.kind !== "ready") return { kind: "tenant_unavailable" };
    return read.value === null
      ? { kind: "not_found" }
      : { kind: "memory", memory: read.value };
  }
  const shared = await readShared(
    {
      access: {
        sharedMembers: (reader, chatKey, limit) =>
          context.access.sharedMembers(reader, chatKey, limit, tenantId),
      },
      read: context.read,
      logger: context.logger,
      policy: context.policy,
      event: "memory.across",
    },
    { actor, chatKey: null, deadline: request.deadline },
    (db, member) => find(db, member.chatKeys),
  );
  const found = shared.reads[0]?.found;
  if (found !== undefined && found !== null)
    return { kind: "memory", memory: found };
  // A member that shares chats but was not read is unavailable, not absent.
  return shared.coverage.sharedMembers > shared.coverage.sharedMembersRead
    ? { kind: "tenant_unavailable" }
    : { kind: "not_found" };
}
