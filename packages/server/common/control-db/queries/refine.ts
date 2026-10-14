import { sql } from "kysely";
import type { ControlDb } from "../client";
import { scope as memberScope } from "./eligibility";
import { assignedChats, canonicalOf } from "./replyable-targets";

type RefineInput = {
  groupId: string;
  actor: string;
  /** The caller's chat where the composer is (the target's display location, C45). */
  chatKey: string;
  targetKey: string;
};
type RefineRow = {
  display_canonical: string | null;
  target_canonical: string | null;
  source_message_id: string | null;
  assigned: number;
  registered: number;
};
/** Whether the caller may refine a draft for the target, and the target's message when it may. */
export type RefineTarget =
  | { kind: "target"; sourceMessageId: string }
  | { kind: "not_authorized" | "not_replyable" | "unknown_chat" };

function decide(row: r<RefineRow> | undefined): RefineTarget {
  if (
    row === undefined ||
    row.display_canonical === null ||
    row.assigned !== 1 ||
    // The target belongs to another chat than the one the composer is in.
    (row.target_canonical !== null &&
      row.target_canonical !== row.display_canonical)
  )
    return { kind: "not_authorized" };
  if (row.registered !== 1) return { kind: "unknown_chat" };
  return row.source_message_id === null
    ? { kind: "not_replyable" }
    : { kind: "target", sourceMessageId: row.source_message_id };
}

/**
 * Authorizes a refinement in one statement, as a suggestion read is (target
 * §4.2, C45): the caller is a member of the active, entitled group, the
 * composer's chat is the caller's own registration of a canonical chat a
 * member assigned to the group, and the target is a replyable target of that
 * canonical chat. No tenant DB is opened.
 */
export async function refineTarget(
  control: ControlDb,
  input: r<RefineInput>,
): Promise<RefineTarget> {
  const result = await sql<RefineRow>`WITH
    scope AS (${memberScope(input.groupId, input.actor)}),
    display AS (SELECT ${canonicalOf(input.chatKey)} AS canonical),
    owners AS (${assignedChats(input.groupId, sql<string | null>`(SELECT canonical FROM display)`)})
    SELECT display.canonical AS display_canonical,
      target.canonical_chat_id AS target_canonical, target.source_message_id,
      EXISTS (SELECT 1 FROM owners) AS assigned,
      EXISTS (SELECT 1 FROM chats WHERE owner_tenant_id = ${input.actor}
        AND chat_key = ${input.chatKey}) AS registered
    FROM scope CROSS JOIN display
    LEFT JOIN replyable_targets AS target ON target.target_key = ${input.targetKey}`.execute(
    control.db,
  );
  return decide(result.rows[0]);
}
