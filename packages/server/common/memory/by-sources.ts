import type {
  createMemoryActionQueries,
  SharedMember,
} from "@server/common/control-db/queries/memory-actions";
import { errorFields } from "@server/common/platform/errors";
import type { createLogger } from "@server/common/platform/logger";
import {
  memoriesBySources,
  type SourceMemories,
} from "@server/common/tenant-db/queries/memory-sources";
import type { TenantSchema } from "@server/common/tenant-db/schema";
import type { Kysely } from "kysely";

/** One read of a tenant DB; an unreachable or unreadable one is `tenant_unavailable`. */
type TenantRead = <T>(
  tenantId: string,
  signal: AbortSignal,
  work: (db: Kysely<TenantSchema>) => Promise<T>,
) => Promise<{ kind: "ready"; value: T } | { kind: "tenant_unavailable" }>;

/** The caller's limits (target §12: libraries take them as parameters). */
export type BySourcesPolicy = {
  /** At most this many members are read at once. */
  concurrency: number;
  /** Each member read ends after this long, inside the request's deadline. */
  memberTimeoutMs: number;
  /** At most this many sharing members are read for one request. */
  maxMembers: number;
  /** Ids listed per message; `count` carries the rest. */
  idsPerSource: number;
};
export type BySourcesContext = {
  access: Pick<ReturnType<typeof createMemoryActionQueries>, "sharedMembers">;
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
export type BySourcesResult =
  | {
      kind: "sources";
      items: { sourceMessageId: string; count: number; memoryIds: string[] }[];
      coverage: {
        sharedMembers: number;
        sharedMembersRead: number;
        truncated: boolean;
      };
    }
  | { kind: "tenant_unavailable" };
type Found = r<ReadonlyMap<string, SourceMemories>>;
type MemberOutcome = { member: r<SharedMember>; found: Found | null };

/** The member's memories citing the messages, or null when its read failed or ran out of time. */
async function readMember(
  context: r<BySourcesContext>,
  request: r<BySources>,
  member: r<SharedMember>,
): Promise<Found | null> {
  if (request.deadline.aborted) return null;
  const signal = AbortSignal.any([
    request.deadline,
    AbortSignal.timeout(context.policy.memberTimeoutMs),
  ]);
  const fields = { tenantId: member.tenantId };
  try {
    const read = await context.read(member.tenantId, signal, (db) =>
      memoriesBySources(db, {
        chatKeys: member.chatKeys,
        sourceMessageIds: request.sourceMessageIds,
        idsPerSource: context.policy.idsPerSource,
      }),
    );
    if (read.kind === "ready") return read.value;
    context.logger.warn("memory.sources_member_failed", {
      ...fields,
      code: read.kind,
    });
  } catch (error) {
    // One member's failure is counted in coverage, never the request's refusal (C19).
    if (signal.aborted)
      context.logger.warn("memory.sources_member_timed_out", fields);
    else
      context.logger.error("memory.sources_member_failed", {
        ...fields,
        ...errorFields(error),
      });
  }
  return null;
}

/** Reads every member, at most `concurrency` at once, in member order. */
async function readMembers(
  context: r<BySourcesContext>,
  request: r<BySources>,
  members: readonly r<SharedMember>[],
): Promise<r<MemberOutcome>[]> {
  const outcomes: r<MemberOutcome>[] = [];
  let next = 0;
  const lane = async () => {
    while (next < members.length) {
      const index = next++;
      const member = members[index]!;
      outcomes[index] = {
        member,
        found: await readMember(context, request, member),
      };
    }
  };
  const lanes = Math.min(context.policy.concurrency, members.length);
  await Promise.all(Array.from({ length: lanes }, lane));
  return outcomes;
}

/** The members still sharing the same chats now: a read of one that stopped sharing meanwhile is dropped. */
function stillSharing(
  outcomes: readonly r<MemberOutcome>[],
  current: readonly r<SharedMember>[],
): r<MemberOutcome>[] {
  const keys = new Map(
    current.map((member) => [member.tenantId, member.chatKeys.join(" ")]),
  );
  return outcomes.map((outcome) =>
    outcome.found !== null &&
    keys.get(outcome.member.tenantId) === outcome.member.chatKeys.join(" ")
      ? outcome
      : { member: outcome.member, found: null },
  );
}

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
      idsPerSource: context.policy.idsPerSource,
    }),
  );
  return read.kind === "ready" ? read.value : null;
}

/** One answer per message, in request order: the sources' counts added, their ids listed up to the limit. */
function merged(
  request: r<BySources>,
  sources: readonly (Found | null)[],
  idsPerSource: number,
) {
  return request.sourceMessageIds.map((sourceMessageId) => {
    let count = 0;
    const memoryIds: string[] = [];
    for (const found of sources) {
      const entry = found?.get(sourceMessageId);
      if (entry === undefined) continue;
      count += entry.count;
      memoryIds.push(...entry.memoryIds);
    }
    return {
      sourceMessageId,
      count,
      memoryIds: memoryIds.slice(0, idsPerSource),
    };
  });
}

/**
 * The active memories citing each message of the caller's chat (P3-17): the
 * caller's own, then those of the members who share the same conversation
 * through a workspace both belong to, read under the access that lets the
 * group's search read them (C12, C17, C35). Only ids and counts leave a
 * tenant. A slow or failed member is counted in coverage, never a refusal;
 * eligibility is read again after the reads, and a member who stopped sharing
 * meanwhile is dropped, so no memory outlives the access that let it be read.
 */
export async function memoriesForSources(
  context: r<BySourcesContext>,
  request: r<BySources>,
): Promise<BySourcesResult> {
  const { access, policy } = context;
  const own = await readOwn(context, request);
  if (own === null) return { kind: "tenant_unavailable" };
  const shared = await access.sharedMembers(
    request.actor,
    request.chatKey,
    policy.maxMembers,
  );
  const read = await readMembers(context, request, shared.members);
  // Nobody shares: nothing was read that access could have withdrawn.
  const current =
    shared.members.length === 0
      ? shared
      : await access.sharedMembers(
          request.actor,
          request.chatKey,
          policy.maxMembers,
        );
  const outcomes = stillSharing(read, current.members);
  return {
    kind: "sources",
    items: merged(
      request,
      [own, ...outcomes.map((outcome) => outcome.found)],
      policy.idsPerSource,
    ),
    coverage: {
      sharedMembers: shared.members.length,
      sharedMembersRead: outcomes.filter((outcome) => outcome.found !== null)
        .length,
      truncated: shared.truncated,
    },
  };
}
