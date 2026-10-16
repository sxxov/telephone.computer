import type { SharedMember } from "@server/common/control-db/queries/memory-actions";
import { errorFields } from "@server/common/platform/errors";
import type { createLogger } from "@server/common/platform/logger";
import type { TenantSchema } from "@server/common/tenant-db/schema";
import type { Kysely } from "kysely";

// Reading memories other members share (C12, C17, C35): the members who share chats with the caller are read
// from their own tenant DBs, a bounded number at once, and what each read found is kept only while the access
// that let it be read still holds. One reader for every request that reads shared memories, so each is bounded
// and fenced the same way.

/** One read of a tenant DB; an unreachable or unreadable one is `tenant_unavailable`. */
export type TenantRead = <T>(
  tenantId: string,
  signal: AbortSignal,
  work: (db: Kysely<TenantSchema>) => Promise<T>,
) => Promise<{ kind: "ready"; value: T } | { kind: "tenant_unavailable" }>;

/** The caller's limits (target section 12: libraries take them as parameters). */
export type SharedReadPolicy = {
  /** At most this many members are read at once. */
  concurrency: number;
  /** Each member read ends after this long, inside the request's deadline. */
  memberTimeoutMs: number;
  /** At most this many sharing members are read for one request. */
  maxMembers: number;
};
export type SharedReadContext = {
  access: {
    /**
     * The members sharing chats with `actor` (the same conversation as
     * `chatKey`, or any when it is null; only `owner` when given), at most
     * `limit`.
     */
    sharedMembers(
      actor: string,
      chatKey: string | null,
      limit: number,
      owner?: string,
    ): Promise<{ members: SharedMember[]; truncated: boolean }>;
  };
  read: TenantRead;
  logger: r<ReturnType<typeof createLogger>>;
  policy: SharedReadPolicy;
  /** The log event prefix of a member's failure: `${event}_member_failed` and `${event}_member_timed_out`. */
  event: string;
};
export type SharedReadRequest = {
  actor: string;
  /** Narrows the members to those showing the same conversation as this chat of the caller's; none reads every shared chat. */
  chatKey: string | null;
  /** The request's deadline: members not read by then are counted as not read. */
  deadline: AbortSignal;
};
/** What one member's tenant gave, with the member and the chats it was read over. */
type MemberRead<T> = { member: r<SharedMember>; found: T };
export type SharedRead<T> = {
  /** The members read, still sharing the same chats now, in member order. */
  reads: MemberRead<T>[];
  coverage: {
    sharedMembers: number;
    sharedMembersRead: number;
    truncated: boolean;
  };
};
/** `read` is null when the member's read failed or ran out of time; a read that found nothing is `{ value }` still. */
type Outcome<T> = { member: r<SharedMember>; read: { value: T } | null };

/** The member's read, or null when it failed or ran out of time. */
async function readMember<T>(
  context: r<SharedReadContext>,
  request: r<SharedReadRequest>,
  member: r<SharedMember>,
  work: (db: Kysely<TenantSchema>, member: r<SharedMember>) => Promise<T>,
): Promise<{ value: T } | null> {
  if (request.deadline.aborted) return null;
  const signal = AbortSignal.any([
    request.deadline,
    AbortSignal.timeout(context.policy.memberTimeoutMs),
  ]);
  const fields = { tenantId: member.tenantId };
  try {
    const read = await context.read(member.tenantId, signal, (db) =>
      work(db, member),
    );
    if (read.kind === "ready") return { value: read.value };
    context.logger.warn(`${context.event}_member_failed`, {
      ...fields,
      code: read.kind,
    });
  } catch (error) {
    // One member's failure is counted in coverage, never the request's refusal (C19).
    if (signal.aborted)
      context.logger.warn(`${context.event}_member_timed_out`, fields);
    else
      context.logger.error(`${context.event}_member_failed`, {
        ...fields,
        ...errorFields(error),
      });
  }
  return null;
}

/** Reads every member, at most `concurrency` at once, in member order. */
async function readMembers<T>(
  context: r<SharedReadContext>,
  request: r<SharedReadRequest>,
  members: readonly r<SharedMember>[],
  work: (db: Kysely<TenantSchema>, member: r<SharedMember>) => Promise<T>,
): Promise<Outcome<T>[]> {
  const outcomes: Outcome<T>[] = [];
  let next = 0;
  const lane = async () => {
    while (next < members.length) {
      const index = next++;
      const member = members[index]!;
      outcomes[index] = {
        member,
        read: await readMember(context, request, member, work),
      };
    }
  };
  const lanes = Math.min(context.policy.concurrency, members.length);
  await Promise.all(Array.from({ length: lanes }, lane));
  return outcomes;
}

/** Outcomes of the members still sharing the same chats now: a read of one that stopped sharing meanwhile is dropped. */
function stillSharing<T>(
  outcomes: readonly Outcome<T>[],
  current: readonly r<SharedMember>[],
): Outcome<T>[] {
  const keys = new Map(
    current.map((member) => [member.tenantId, member.chatKeys.join(" ")]),
  );
  return outcomes.map((outcome) =>
    outcome.read !== null &&
    keys.get(outcome.member.tenantId) === outcome.member.chatKeys.join(" ")
      ? outcome
      : { member: outcome.member, read: null },
  );
}

/**
 * Runs `work` on each member's tenant DB over the chats they share with the
 * caller, bounded and under the request's deadline, then reads the sharing
 * again: a member who stopped sharing meanwhile is dropped, so no memory
 * outlives the access that let it be read. A slow or failed member is counted
 * in coverage, never a refusal.
 */
export async function readShared<T>(
  context: r<SharedReadContext>,
  request: r<SharedReadRequest>,
  work: (db: Kysely<TenantSchema>, member: r<SharedMember>) => Promise<T>,
): Promise<SharedRead<T>> {
  const { access, policy } = context;
  const shared = await access.sharedMembers(
    request.actor,
    request.chatKey,
    policy.maxMembers,
  );
  const read = await readMembers(context, request, shared.members, work);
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
  const reads = outcomes.flatMap((outcome): MemberRead<T>[] =>
    outcome.read === null
      ? []
      : [{ member: outcome.member, found: outcome.read.value }],
  );
  return {
    reads,
    coverage: {
      sharedMembers: shared.members.length,
      sharedMembersRead: reads.length,
      truncated: shared.truncated,
    },
  };
}
