import type { createEligibilityQueries } from "@server/common/control-db/queries/eligibility";
import type { createMemoryAccessQueries } from "@server/common/control-db/queries/memory-access";
import type { TenantSchema } from "@server/common/tenant-db/schema";
import type { Kysely } from "kysely";
import { memoryPage, type MemoryPage, type MemoryPosition } from "./browse";

/** One read of an owner's tenant DB; an unreachable or unreadable one is `tenant_unavailable`. */
type TenantRead = <T>(
  tenantId: string,
  signal: AbortSignal,
  work: (db: Kysely<TenantSchema>) => Promise<T>,
) => Promise<{ kind: "ready"; value: T } | { kind: "tenant_unavailable" }>;

export type GroupBrowseContext = {
  access: Pick<ReturnType<typeof createMemoryAccessQueries>, "sharedChats">;
  eligibility: Pick<ReturnType<typeof createEligibilityQueries>, "accessEpoch">;
  /** Owner tenant DBs, read through the pool's cached read clients. */
  read: TenantRead;
};
export type GroupBrowse = {
  groupId: string;
  /** The member who browses; the group's members may read its shared memories (C17). */
  actor: string;
  assignmentId: string;
  /** The page starts after this memory, read under this access epoch; the first page has none. */
  after?: MemoryPosition & { accessEpoch: number };
  limit: number;
  signal: AbortSignal;
};
export type GroupBrowseResult =
  | ({ kind: "memories"; accessEpoch: number } & MemoryPage)
  | {
      kind:
        | "not_authorized"
        | "not_found"
        | "access_changed"
        | "tenant_unavailable";
    };

/**
 * One page of an assignment's memories for a group member (C17, C35):
 * authorized once by membership and assignment under the group's access
 * epoch, read from the owner's tenant DB over the assignment's chats only,
 * then fenced by the epoch. A cursor from another epoch, or an access change
 * while the page was read (an unassignment, a membership or entitlement
 * change), answers `access_changed`, so no page outlives the access that
 * authorized it and a client never mixes pages of two epochs.
 */
export async function browseGroupMemories(
  context: r<GroupBrowseContext>,
  browse: r<GroupBrowse>,
): Promise<GroupBrowseResult> {
  const access = await context.access.sharedChats(
    browse.groupId,
    browse.actor,
    browse.assignmentId,
  );
  if (access === null) return { kind: "not_authorized" };
  if (
    browse.after !== undefined &&
    browse.after.accessEpoch !== access.accessEpoch
  )
    return { kind: "access_changed" };
  const { chats } = access;
  if (chats === null) return { kind: "not_found" };
  const { after } = browse;
  const page = await context.read(chats.tenantId, browse.signal, (db) =>
    memoryPage(db, {
      chatKeys: chats.chatKeys,
      ...(after === undefined
        ? {}
        : {
            after: {
              sourceStartAt: after.sourceStartAt,
              recordedAt: after.recordedAt,
              id: after.id,
            },
          }),
      limit: browse.limit,
    }),
  );
  if (page.kind !== "ready") return { kind: page.kind };
  const current = await context.eligibility.accessEpoch(
    browse.groupId,
    browse.actor,
  );
  if (current === null) return { kind: "not_authorized" };
  if (current !== access.accessEpoch) return { kind: "access_changed" };
  return { kind: "memories", accessEpoch: current, ...page.value };
}
