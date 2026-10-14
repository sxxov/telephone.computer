import type { DeleteGroupResult } from "@common/contracts/http/groups";
import { sql } from "kysely";
import type { ControlDb } from "../client";
import { changeStatements, groupRecipients } from "./changes";

/**
 * Deletes a paid group for its owner in one batch at any group size (C19):
 * the group is marked deleted and its access epoch advances, so every read
 * and every cached result treats it as gone at once (target §5.5); its
 * entitlement stops funding work; and every member gets `group_members` and
 * `group_chats` entries in the same batch (C120). Disposal then removes the
 * group's rows in bounded batches. Owner memories live in the owners' tenant
 * DBs, which this never touches.
 */
export async function deleteGroup(
  control: ControlDb,
  actor: string,
  groupId: string,
  now: number,
  signal: AbortSignal,
): Promise<DeleteGroupResult> {
  // Evaluated before the update in the same transaction, so the entries are written exactly when it deletes.
  const deletable = sql<boolean>`EXISTS (SELECT 1 FROM groups
    WHERE id = ${groupId} AND deleted_at IS NULL
      AND EXISTS (SELECT 1 FROM group_members
        WHERE group_id = ${groupId} AND tenant_id = ${actor} AND role = 'owner'))`;
  return control.withWriteRetry(async () => {
    const results = await control.batch([
      ...(["group_members", "group_chats"] as const).flatMap((kind) =>
        changeStatements({
          kind,
          recipients: groupRecipients(groupId),
          when: deletable,
          now,
        }),
      ),
      sql`UPDATE entitlements SET active = 0 WHERE group_id = ${groupId} AND ${deletable}`,
      sql`UPDATE groups SET deleted_at = ${now}, access_epoch = access_epoch + 1
        WHERE id = ${groupId} AND ${deletable}`,
      sql`SELECT owner_tenant_id = ${actor} AND deleted_at IS NOT NULL AS deleted_by_actor
        FROM groups WHERE id = ${groupId}`,
    ]);
    if (results.at(-2)!.rowsAffected > 0) return { kind: "deleted" };
    return results.at(-1)!.rows[0]?.deleted_by_actor
      ? { kind: "existing" }
      : { kind: "not_authorized" };
  }, signal);
}

/**
 * What a disposed group's name becomes, here and in its creation receipt:
 * only content-free receipts outlive a group (identity-and-billing.md).
 */
const DISPOSED_GROUP_NAME = "(deleted)";

/** One disposal batch: the group it worked on, rows removed, and whether none are left. */
export type DisposalBatch = {
  groupId: string;
  removed: number;
  disposed: boolean;
};

/**
 * Removes one bounded batch of the oldest deleted group's server state: at
 * most `limit` rows from each of its suggestion dependencies, suggestion
 * cache rows, chat and Select All assignments, invitations and memberships.
 * The batch that finds none left marks the group disposed and replaces its
 * user-typed name, and the copy in its creation receipt, with
 * `DISPOSED_GROUP_NAME`. Its ids, timestamps, consumed grant and inactive
 * entitlement stay.
 * Readers already treat the group as gone, so the order does not matter. A
 * read that finds no group to dispose of takes no write lock.
 */
export async function disposeDeletedGroups(
  control: ControlDb,
  sweep: r<{ now: number; limit: number }>,
  signal: AbortSignal,
): Promise<DisposalBatch | null> {
  signal.throwIfAborted();
  const group = await control.db
    .selectFrom("groups")
    .select("id")
    .where("deleted_at", "is not", null)
    .where("disposed_at", "is", null)
    .orderBy("deleted_at")
    .orderBy("id")
    .limit(1)
    .executeTakeFirst();
  if (group === undefined) return null;
  const id = group.id;
  const { limit } = sweep;
  const assignments = (mode: "chat" | "select_all") =>
    sql`SELECT id FROM group_assignments WHERE group_id = ${id} AND mode = ${mode}`;
  const results = await control.withWriteRetry(
    () =>
      control.batch([
        sql`DELETE FROM suggestion_dependencies WHERE rowid IN (
          SELECT dependency.rowid FROM suggestion_cache AS cache
          JOIN suggestion_dependencies AS dependency ON dependency.suggestion_id = cache.id
          WHERE cache.group_id = ${id} LIMIT ${limit})`,
        sql`DELETE FROM suggestion_cache WHERE id IN (
          SELECT id FROM suggestion_cache AS cache WHERE group_id = ${id}
            AND NOT EXISTS (SELECT 1 FROM suggestion_dependencies WHERE suggestion_id = cache.id)
          LIMIT ${limit})`,
        sql`DELETE FROM group_assignments WHERE id IN (${assignments("chat")} LIMIT ${limit})`,
        sql`DELETE FROM group_assignments WHERE id IN (${assignments("select_all")} LIMIT ${limit})`,
        sql`DELETE FROM group_invitations WHERE id IN (
          SELECT id FROM group_invitations WHERE group_id = ${id} LIMIT ${limit})`,
        sql`DELETE FROM group_members WHERE rowid IN (
          SELECT rowid FROM group_members WHERE group_id = ${id} LIMIT ${limit})`,
        sql`UPDATE groups SET disposed_at = ${sweep.now}, name = ${DISPOSED_GROUP_NAME}
          WHERE id = ${id} AND deleted_at IS NOT NULL AND disposed_at IS NULL
            AND NOT EXISTS (SELECT 1 FROM suggestion_cache WHERE group_id = ${id})
            AND NOT EXISTS (${assignments("chat")})
            AND NOT EXISTS (${assignments("select_all")})
            AND NOT EXISTS (SELECT 1 FROM group_invitations WHERE group_id = ${id})
            AND NOT EXISTS (SELECT 1 FROM group_members WHERE group_id = ${id})`,
        sql`UPDATE group_creation_operations SET name = ${DISPOSED_GROUP_NAME}
          WHERE group_id = ${id} AND changes() > 0`,
      ]),
    signal,
  );
  const stamped = results.length - 2;
  return {
    groupId: id,
    removed: results
      .slice(0, stamped)
      .reduce((sum, result) => sum + result.rowsAffected, 0),
    disposed: results[stamped]!.rowsAffected > 0,
  };
}
