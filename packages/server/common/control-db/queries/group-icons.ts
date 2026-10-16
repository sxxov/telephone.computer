import type {
  SetGroupIcon,
  SetGroupIconResult,
} from "@common/contracts/http/group-icons";
import { sql } from "kysely";
import type { ControlDb } from "../client";
import { CHANGED, changeStatements, groupRecipients } from "./changes";
import { readGroupScope } from "./group-members";

/**
 * Sets, changes or removes a group's icon, for its owner only. An icon is
 * cosmetic, so the access epoch stays; every member's feed gets a
 * `group_members` entry so their reads of the group are refreshed (C120).
 */
export function setGroupIcon(
  control: ControlDb,
  actor: string,
  groupId: string,
  input: r<SetGroupIcon>,
  now: number,
  signal: AbortSignal,
): Promise<SetGroupIconResult> {
  const glyph = input.icon?.glyph ?? null;
  const color = input.icon?.color ?? null;
  return control.withWriteRetry(async () => {
    const scope = await readGroupScope(control, actor, groupId);
    if (
      scope === undefined ||
      scope.status === "expired" ||
      scope.role !== "owner"
    )
      return { kind: "not_authorized" };
    const results = await control.batch([
      sql`UPDATE groups SET icon_glyph = ${glyph}, icon_color = ${color}
        WHERE id = ${groupId} AND deleted_at IS NULL
          AND (icon_glyph IS NOT ${glyph} OR icon_color IS NOT ${color})`,
      ...changeStatements({
        kind: "group_members",
        recipients: groupRecipients(groupId),
        when: CHANGED,
        now,
      }),
    ]);
    return { kind: results[0]!.rowsAffected > 0 ? "changed" : "existing" };
  }, signal);
}
