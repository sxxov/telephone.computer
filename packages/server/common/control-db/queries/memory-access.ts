import type {
  SharedAssignmentsPage,
  SharedAssignmentsResult,
} from "@common/contracts/http/memories";
import { sql } from "kysely";
import type { ControlDb } from "../client";
import { scope } from "./eligibility";

// Who may browse which memories (C17, C35). A member browses an assignment
// only while the group's search would read it: the group is active and
// entitled, the reader is a member, and the assignment's owner is a member
// with a ready tenant. A memory is shared through its own chat's assignment.

type AccessPolicy = { requiredSchemaVersion: number };
/** An assignment's owner and the chats it shares: one chat, or every chat the owner registered. */
type SharedChats = { tenantId: string; chatKeys: string[] };

/** The group's assignments (or the one named) whose owner is a member with a ready tenant. */
function shared(
  groupId: string,
  requiredSchemaVersion: number,
  assignmentId?: string,
) {
  const one =
    assignmentId === undefined
      ? sql``
      : sql`AND assignment.id = ${assignmentId}`;
  return sql`SELECT assignment.id, assignment.owner_tenant_id, assignment.mode,
      assignment.chat_key, assignment.created_at
    FROM group_assignments AS assignment
    JOIN group_members AS member ON member.group_id = assignment.group_id
      AND member.tenant_id = assignment.owner_tenant_id
    JOIN tenants ON tenants.user_id = assignment.owner_tenant_id
      AND tenants.state = 'ready' AND tenants.schema_version >= ${requiredSchemaVersion}
    WHERE assignment.group_id = ${groupId} ${one}`;
}

type AssignmentCursor = NonNullable<SharedAssignmentsPage["cursor"]>;

function after(cursor: r<AssignmentCursor> | undefined) {
  return cursor === undefined
    ? sql`1`
    : sql`(shared.created_at, shared.id) < (${cursor.createdAt}, ${cursor.assignmentId})`;
}

type ListRow = {
  access_epoch: number;
  id: string | null;
  owner_tenant_id: string | null;
  mode: "chat" | "select_all" | null;
  created_at: number | null;
};
type AssignmentRow = {
  access_epoch: number;
  owner_tenant_id: string | null;
  chat_keys: string | null;
};

class MemoryAccessQueries {
  readonly #control: ControlDb;
  readonly #policy: r<AccessPolicy>;

  constructor(control: ControlDb, policy: r<AccessPolicy>) {
    this.#control = control;
    this.#policy = policy;
  }

  /** Whether the user's own memory database is ready to read; before that it holds no memories. */
  async ownTenantReady(tenantId: string): Promise<boolean> {
    const tenant = await this.#control.db
      .selectFrom("tenants")
      .select("user_id")
      .where("user_id", "=", tenantId)
      .where("state", "=", "ready")
      .where("schema_version", ">=", this.#policy.requiredSchemaVersion)
      .executeTakeFirst();
    return tenant !== undefined;
  }

  /**
   * One page of the assignments `actor` may browse in `groupId`, newest
   * first, read under the group's access epoch in one statement. A cursor
   * from another epoch answers `access_changed`, so a client never mixes
   * pages of two epochs.
   */
  async sharedAssignments(
    groupId: string,
    actor: string,
    page: r<SharedAssignmentsPage>,
  ): Promise<SharedAssignmentsResult> {
    const result = await sql<ListRow>`WITH
      scope AS (${scope(groupId, actor)}),
      shared AS (${shared(groupId, this.#policy.requiredSchemaVersion)})
      SELECT scope.access_epoch, shared.id, shared.owner_tenant_id,
        shared.mode, shared.created_at
      FROM scope LEFT JOIN shared ON ${after(page.cursor)}
      ORDER BY shared.created_at DESC, shared.id DESC
      LIMIT ${page.limit + 1}`.execute(this.#control.db);
    const first = result.rows[0];
    if (first === undefined) return { kind: "not_authorized" };
    const accessEpoch = first.access_epoch;
    if (page.cursor !== undefined && page.cursor.accessEpoch !== accessEpoch)
      return { kind: "access_changed" };
    const items = result.rows.flatMap((row) =>
      row.id === null ||
      row.owner_tenant_id === null ||
      row.mode === null ||
      row.created_at === null
        ? []
        : [
            {
              assignmentId: row.id,
              memberTenantId: row.owner_tenant_id,
              mode: row.mode,
              assignedAt: Number(row.created_at),
            },
          ],
    );
    const more = items.length > page.limit;
    if (more) items.pop();
    const last = items.at(-1);
    return {
      kind: "assignments",
      accessEpoch,
      items,
      next:
        more && last !== undefined
          ? `${accessEpoch}.${last.assignedAt}.${last.assignmentId}`
          : null,
    };
  }

  /**
   * The owner and chats of one assignment `actor` may browse, with the
   * group's access epoch, in one statement: null when the actor may not read
   * the group, `chats: null` when the group shares no such assignment.
   */
  async sharedChats(
    groupId: string,
    actor: string,
    assignmentId: string,
  ): Promise<{ accessEpoch: number; chats: SharedChats | null } | null> {
    const result = await sql<AssignmentRow>`WITH
      scope AS (${scope(groupId, actor)}),
      shared AS (${shared(groupId, this.#policy.requiredSchemaVersion, assignmentId)})
      SELECT scope.access_epoch, shared.owner_tenant_id,
        CASE shared.mode WHEN 'chat' THEN json_array(shared.chat_key)
          ELSE (SELECT json_group_array(chats.chat_key)
            FROM chats WHERE chats.owner_tenant_id = shared.owner_tenant_id)
        END AS chat_keys
      FROM scope LEFT JOIN shared ON 1`.execute(this.#control.db);
    const row = result.rows[0];
    if (row === undefined) return null;
    return {
      accessEpoch: row.access_epoch,
      chats:
        row.owner_tenant_id === null || row.chat_keys === null
          ? null
          : {
              tenantId: row.owner_tenant_id,
              // The statement builds this array of chat keys itself, unordered: hosted libSQL rejects
              // ORDER BY inside an aggregate.
              chatKeys: (JSON.parse(row.chat_keys) as string[]).sort(),
            },
    };
  }
}

export function createMemoryAccessQueries(
  control: ControlDb,
  policy: r<AccessPolicy>,
) {
  return new MemoryAccessQueries(control, policy);
}
