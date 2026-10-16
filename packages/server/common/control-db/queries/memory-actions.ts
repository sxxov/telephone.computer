import { sql } from "kysely";
import type { ControlDb } from "../client";

// What the memory actions of the final UI ask the control DB (P3-17): which
// members share a conversation with a user, and the state of a user's clear.

type ActionPolicy = { requiredSchemaVersion: number };
/** A member whose memories of the shared conversation the user may read, and the member's chats of it. */
export type SharedMember = { tenantId: string; chatKeys: string[] };
type MemberRow = { owner: string; chat_key: string };

/**
 * The chats of other members that the group's search would read and, when
 * `chatKey` is given, that show the same conversation as the user's chat
 * (`canonical_chat_id`, so members on different accounts of one WhatsApp
 * group share it, C40). The group is active, entitled and not deleted, the
 * user and the owner are both its members, the owner's tenant is ready, and
 * the chat is assigned: directly or by the owner's Select All (C12, C17,
 * C35). A user's own chats are not here: they read their own tenant.
 */
function sharedChats(
  actor: string,
  chatKey: string | null,
  policy: r<ActionPolicy>,
  owner?: string,
) {
  const only =
    owner === undefined
      ? sql``
      : sql`AND assignment.owner_tenant_id = ${owner}`;
  const conversation =
    chatKey === null
      ? sql``
      : sql`AND coalesce(chats.canonical_chat_id, chats.chat_key) = (
        SELECT coalesce(mine.canonical_chat_id, mine.chat_key) FROM chats AS mine
        WHERE mine.owner_tenant_id = ${actor} AND mine.chat_key = ${chatKey})`;
  return sql`SELECT DISTINCT assignment.owner_tenant_id AS owner, chats.chat_key
    FROM group_members AS me
    JOIN groups ON groups.id = me.group_id AND groups.status = 'active'
      AND groups.deleted_at IS NULL
    JOIN entitlements ON entitlements.group_id = groups.id AND entitlements.active = 1
    JOIN group_assignments AS assignment ON assignment.group_id = groups.id
    JOIN group_members AS member ON member.group_id = groups.id
      AND member.tenant_id = assignment.owner_tenant_id
    JOIN tenants ON tenants.user_id = assignment.owner_tenant_id
      AND tenants.state = 'ready' AND tenants.schema_version >= ${policy.requiredSchemaVersion}
    JOIN chats ON chats.owner_tenant_id = assignment.owner_tenant_id
      AND (assignment.mode = 'select_all' OR chats.chat_key = assignment.chat_key)
    WHERE me.tenant_id = ${actor} AND assignment.owner_tenant_id <> ${actor}
      ${only} ${conversation}`;
}

type StatusRow = {
  state:
    | "queued"
    | "leased"
    | "succeeded"
    | "failed_retryable"
    | "failed_final"
    | "cancelled";
  progress: string;
  result_summary: string;
};

class MemoryActionQueries {
  readonly #control: ControlDb;
  readonly #policy: r<ActionPolicy>;

  constructor(control: ControlDb, policy: r<ActionPolicy>) {
    this.#control = control;
    this.#policy = policy;
  }

  /**
   * At most `limit` members sharing the user's chat's conversation with them
   * (or any chat, without `chatKey`), in tenant order, with their chats of
   * it; `truncated` says more exist. With `owner`, only that member.
   */
  async sharedMembers(
    actor: string,
    chatKey: string | null,
    limit: number,
    owner?: string,
  ): Promise<{ members: SharedMember[]; truncated: boolean }> {
    const result = await sql<MemberRow>`WITH
      shared AS (${sharedChats(actor, chatKey, this.#policy, owner)}),
      owners AS (SELECT DISTINCT owner FROM shared ORDER BY owner LIMIT ${limit + 1})
      SELECT shared.owner, shared.chat_key FROM shared
      JOIN owners ON owners.owner = shared.owner
      ORDER BY shared.owner, shared.chat_key`.execute(this.#control.db);
    const members = new Map<string, string[]>();
    for (const row of result.rows)
      members.set(row.owner, [...(members.get(row.owner) ?? []), row.chat_key]);
    const all = [...members].map(([tenantId, chatKeys]) => ({
      tenantId,
      chatKeys,
    }));
    return { members: all.slice(0, limit), truncated: all.length > limit };
  }

  /** Whether the user registered this chat: only its owner may clear its memories. */
  async ownsChat(tenantId: string, chatKey: string): Promise<boolean> {
    const chat = await this.#control.db
      .selectFrom("chats")
      .select("id")
      .where("owner_tenant_id", "=", tenantId)
      .where("chat_key", "=", chatKey)
      .executeTakeFirst();
    return chat !== undefined;
  }

  /** The user's clear of this chat that has not finished, oldest first. */
  async runningClear(
    tenantId: string,
    chatKey: string,
  ): Promise<string | null> {
    const job = await this.#control.db
      .selectFrom("jobs")
      .select("id")
      .where("kind", "=", "clear_chat_memories")
      .where("tenant_id", "=", tenantId)
      .where("chat_key", "=", chatKey)
      .where("state", "in", ["queued", "leased", "failed_retryable"])
      .orderBy("created_at")
      .orderBy("id")
      .executeTakeFirst();
    return job?.id ?? null;
  }

  /** The state of one of the user's clears; null for any other job. */
  async clearStatus(
    tenantId: string,
    jobId: string,
  ): Promise<{
    state: "pending" | "done" | "failed";
    clearedCount: number;
  } | null> {
    const result = await sql<StatusRow>`SELECT state, progress, result_summary
      FROM jobs WHERE id = ${jobId} AND tenant_id = ${tenantId}
        AND kind = 'clear_chat_memories'`.execute(this.#control.db);
    const job = result.rows[0];
    if (job === undefined) return null;
    // The job's own writers produce these two objects, validated against its kind's schemas.
    const progress = JSON.parse(job.progress) as { processedCount?: number };
    const summary = JSON.parse(job.result_summary) as {
      invalidatedCount?: number;
    };
    if (job.state === "succeeded")
      return { state: "done", clearedCount: summary.invalidatedCount ?? 0 };
    const failed = job.state === "failed_final" || job.state === "cancelled";
    return {
      state: failed ? "failed" : "pending",
      clearedCount: progress.processedCount ?? 0,
    };
  }
}

export function createMemoryActionQueries(
  control: ControlDb,
  policy: r<ActionPolicy>,
) {
  return new MemoryActionQueries(control, policy);
}
