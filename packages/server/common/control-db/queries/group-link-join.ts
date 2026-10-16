import type { JoinGroupResult } from "@common/contracts/http/groups";
import { sql } from "kysely";
import type { ControlDb } from "../client";
import type { JoinCredential } from "./group-join";

/**
 * The credential a Space invite link gives its holder, or why there is none:
 * `undefined` when no link has this token (so it may be an email invitation's
 * code), `invalid_invitation` when the link is revoked, expired or its Space is
 * gone, and `existing` when the holder is already a member (a link opened
 * twice, or by a member, spends nothing).
 *
 * A link admits a person once, and at most `max_uses` people. Both are decided
 * inside the join's batch, so racing joins cannot pass the cap or spend one
 * link twice for one person. A member who left or was removed was admitted
 * once and is not admitted again by the same link: the owner makes a new one.
 */
export async function readLinkCredential(
  control: ControlDb,
  actor: string,
  tokenHash: string,
  now: number,
): Promise<JoinCredential | JoinGroupResult | undefined> {
  const link = await control.db
    .selectFrom("group_invite_links as link")
    .innerJoin("groups", "groups.id", "link.group_id")
    .leftJoin("entitlements", "entitlements.group_id", "groups.id")
    .leftJoin("group_members as member", (join) =>
      join
        .onRef("member.group_id", "=", "groups.id")
        .on("member.tenant_id", "=", actor),
    )
    .select([
      "link.id",
      "link.group_id",
      "link.revoked_at",
      "link.expires_at",
      "groups.access_epoch",
      "groups.status",
      "groups.deleted_at",
      "entitlements.active",
      "member.tenant_id as member",
    ])
    .where("link.token_hash", "=", tokenHash)
    .executeTakeFirst();
  if (link === undefined) return undefined;
  const { id, group_id: groupId, access_epoch: epoch } = link;
  if (
    link.revoked_at !== null ||
    link.expires_at <= now ||
    link.deleted_at !== null ||
    link.active !== 1 ||
    (link.status !== "provisioning" && link.status !== "active")
  )
    return { kind: "invalid_invitation" };
  if (link.member !== null)
    return { kind: "existing", groupId, accessEpoch: epoch };
  const admitted = sql<boolean>`EXISTS (SELECT 1 FROM group_invite_links AS link
    JOIN groups ON groups.id = link.group_id JOIN entitlements ON entitlements.group_id = groups.id
    WHERE link.id = ${id} AND link.revoked_at IS NULL AND link.expires_at > ${now}
      AND groups.access_epoch = ${epoch} AND groups.deleted_at IS NULL
      AND groups.status IN ('provisioning', 'active') AND entitlements.active = 1
      AND (SELECT count(*) FROM group_link_joins WHERE link_id = link.id) < link.max_uses
      AND NOT EXISTS (SELECT 1 FROM group_link_joins WHERE link_id = link.id AND tenant_id = ${actor})
      AND NOT EXISTS (SELECT 1 FROM group_members WHERE group_id = link.group_id AND tenant_id = ${actor}))`;
  return {
    groupId,
    epoch,
    role: "member",
    admitted,
    spend: (available) =>
      sql`INSERT INTO group_link_joins (link_id, tenant_id, joined_at)
        SELECT ${id}, ${actor}, ${now} WHERE ${admitted} AND ${available}
        ON CONFLICT (link_id, tenant_id) DO NOTHING`,
    spent: sql<boolean>`EXISTS (SELECT 1 FROM group_link_joins
      WHERE link_id = ${id} AND tenant_id = ${actor} AND joined_at = ${now})`,
  };
}
