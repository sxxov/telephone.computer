import type { InitialSelection } from "@common/contracts/http/groups";
import { sql, type RawBuilder } from "kysely";
import { assignmentIdSql } from "./assignments";
import { CHANGED, changeStatements, groupRecipients } from "./changes";

/**
 * A new Space's first chats, as statements for the batch that creates it (C131). They run only where the
 * group row exists, which only the batch that made it can say (its id is fresh), so a replay of the operation
 * adds nothing and a refused creation leaves nothing.
 *
 * `known` is true when the selection names no chat the owner has not registered; the creation is refused
 * as a whole when it is false, so a Space never starts with fewer chats than the person picked.
 */
export function initialSelection(
  actor: string,
  groupId: string,
  selection: r<InitialSelection> | undefined,
  now: number,
): { known: RawBuilder<boolean>; effects: readonly RawBuilder<unknown>[] } {
  if (selection === undefined) return { known: sql<boolean>`1`, effects: [] };
  const created = sql<boolean>`EXISTS (SELECT 1 FROM groups WHERE id = ${groupId})`;
  const insert =
    selection.mode === "all"
      ? sql`INSERT INTO group_assignments
          (id, group_id, owner_tenant_id, mode, chat_key, created_at)
          SELECT ${assignmentIdSql()}, ${groupId}, ${actor}, 'select_all', NULL, ${now}
          WHERE ${created}`
      : sql`INSERT INTO group_assignments
          (id, group_id, owner_tenant_id, mode, chat_key, created_at)
          SELECT ${assignmentIdSql()}, ${groupId}, ${actor}, 'chat', chat_key, ${now}
          FROM chats WHERE owner_tenant_id = ${actor}
            AND chat_key IN (${sql.join(selection.chatKeys)}) AND ${created}
          ON CONFLICT (group_id, owner_tenant_id, chat_key) WHERE mode = 'chat'
          DO NOTHING`;
  const known =
    selection.mode === "all"
      ? sql<boolean>`1`
      : sql<boolean>`(SELECT COUNT(*) FROM chats WHERE owner_tenant_id = ${actor}
          AND chat_key IN (${sql.join(selection.chatKeys)})) = ${selection.chatKeys.length}`;
  return {
    known,
    effects: [
      insert,
      sql`UPDATE groups SET access_epoch = access_epoch + 1 WHERE id = ${groupId} AND changes() > 0`,
      // The owner's other devices learn of the chats (C120).
      ...changeStatements({
        kind: "group_chats",
        recipients: groupRecipients(groupId),
        when: CHANGED,
        now,
      }),
    ],
  };
}
