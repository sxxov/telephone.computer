import { sql } from "kysely";
import type { ControlDb } from "../client";

/** One owner whose memories the group may read, and the chats it may read them from. */
type EligibleOwner = { tenantId: string; chatKeys: string[] };
/** The owners an actor may search in a group, read under one access epoch. */
export type Eligibility = { accessEpoch: number; owners: EligibleOwner[] };
type EligibilityPolicy = { requiredSchemaVersion: number };
type Row = {
  access_epoch: number;
  owner: string | null;
  chat_keys: string | null;
};

/** The group is active, entitled and not deleted, and the actor is one of its members. */
export function scope(groupId: string, actor: string) {
  return sql`SELECT groups.access_epoch FROM groups
    JOIN entitlements ON entitlements.group_id = groups.id
      AND entitlements.active = 1
    JOIN group_members AS actor ON actor.group_id = groups.id
      AND actor.tenant_id = ${actor}
    WHERE groups.id = ${groupId} AND groups.status = 'active'
      AND groups.deleted_at IS NULL`;
}

/**
 * Every (owner, chat) pair whose memories the group shares: the chat is
 * assigned to the group, directly or by the owner's Select All (which covers
 * every chat the owner has registered, including later ones), and the owner
 * is a member with a ready tenant. Chats are grouped per owner.
 */
function eligibleOwners(groupId: string, requiredSchemaVersion: number) {
  return sql`SELECT assigned.owner,
      json_group_array(assigned.chat_key) AS chat_keys
    FROM (
      SELECT owner_tenant_id AS owner, chat_key FROM group_assignments
      WHERE group_id = ${groupId} AND mode = 'chat'
      UNION
      SELECT assignment.owner_tenant_id, chats.chat_key
      FROM group_assignments AS assignment
      JOIN chats ON chats.owner_tenant_id = assignment.owner_tenant_id
      WHERE assignment.group_id = ${groupId} AND assignment.mode = 'select_all'
    ) AS assigned
    JOIN group_members AS member ON member.group_id = ${groupId}
      AND member.tenant_id = assigned.owner
    JOIN tenants ON tenants.user_id = assigned.owner AND tenants.state = 'ready'
      AND tenants.schema_version >= ${requiredSchemaVersion}
    GROUP BY assigned.owner`;
}

/**
 * Which memories a group member may search (C12, C17, C35): those of each
 * owner's assigned chats only. A memory is eligible through its own chat's
 * assignment, never through its owner's membership alone.
 */
export function createEligibilityQueries(
  control: ControlDb,
  policy: r<EligibilityPolicy>,
) {
  return {
    /**
     * The eligible owners and chats for `actor` in `groupId`, with the access
     * epoch they were read under, in one statement; null when the actor may
     * not search the group.
     */
    async eligible(
      groupId: string,
      actor: string,
    ): Promise<Eligibility | null> {
      const result = await sql<Row>`WITH
        scope AS (${scope(groupId, actor)}),
        eligible AS (${eligibleOwners(groupId, policy.requiredSchemaVersion)})
        SELECT scope.access_epoch, eligible.owner, eligible.chat_keys
        FROM scope LEFT JOIN eligible ON 1
        ORDER BY eligible.owner`.execute(control.db);
      const first = result.rows[0];
      if (first === undefined) return null;
      return {
        accessEpoch: first.access_epoch,
        owners: result.rows.flatMap((row) =>
          row.owner === null || row.chat_keys === null
            ? []
            : [
                {
                  tenantId: row.owner,
                  // The statement builds this array of chat keys itself, unordered: hosted libSQL rejects
                  // ORDER BY inside an aggregate.
                  chatKeys: (JSON.parse(row.chat_keys) as string[]).sort(),
                },
              ],
        ),
      };
    },
    /** The group's access epoch while `actor` may still search it; null once it may not. */
    async accessEpoch(groupId: string, actor: string): Promise<number | null> {
      const result = await sql<{
        access_epoch: number;
      }>`${scope(groupId, actor)}`.execute(control.db);
      return result.rows[0]?.access_epoch ?? null;
    },
  };
}
