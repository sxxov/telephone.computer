import type {
  CreateInviteLinkResult,
  ListInviteLinksResult,
} from "@common/contracts/http/group-invite-links";
import type {
  GroupsPage,
  RevokeInviteResult,
} from "@common/contracts/http/groups";
import { AppError } from "@server/common/platform/errors";
import { uuidv7 } from "@server/common/platform/ids";
import { sql } from "kysely";
import type { Clock } from "@server/common/platform/clock";
import type { ControlDb } from "../client";
import { readGroupScope } from "./group-members";
import { seatsFull, seatsOpen } from "./group-seats";
import { hashInviteToken, newInviteToken } from "./invite-tokens";

type LinkPolicy = { ttlMs: number; maxUses: number };

/** Whether the actor may manage links of a group: its owner or an admin, while it can still admit people. */
function mayManageLinks(
  scope: r<NonNullable<Awaited<ReturnType<typeof readGroupScope>>>>,
): boolean {
  return (
    scope.status !== "expired" &&
    scope.status !== "paused" &&
    scope.active === 1 &&
    scope.role !== "member"
  );
}

/**
 * What a token the app named already is: the link an earlier try made with it in this Space, answered again as
 * made; `taken` when it belongs to another Space's link or to a revoked one, which it never joins or re-opens;
 * undefined when no link has it.
 */
async function namedLink(
  control: ControlDb,
  groupId: string,
  token: string,
): Promise<CreateInviteLinkResult | "taken" | undefined> {
  const link = await control.db
    .selectFrom("group_invite_links")
    .select(["id", "group_id", "revoked_at", "expires_at", "max_uses"])
    .where("token_hash", "=", hashInviteToken(token))
    .executeTakeFirst();
  if (link === undefined) return undefined;
  if (link.group_id !== groupId || link.revoked_at !== null) return "taken";
  return {
    kind: "created",
    linkId: link.id,
    token,
    expiresAt: link.expires_at,
    maxUses: link.max_uses,
  };
}

/**
 * Makes a Space invite link for the owner or an admin. The token is shown in
 * this answer only: the row keeps its hash. Joining by it always makes a member.
 * A Space whose members already fill its plan's seats (C134) makes none, as the
 * link could admit nobody; one with a seat left makes it, and each join checks
 * the seats again. The app may name the token (`CreateInviteLink`): the same
 * token again answers the link it made, and a token another Space's link or a
 * revoked link holds is refused as `not_authorized` (the hash is unique).
 */
function createInviteLink(
  control: ControlDb,
  actor: string,
  groupId: string,
  now: number,
  policy: r<LinkPolicy>,
  signal: AbortSignal,
  named?: string,
): Promise<CreateInviteLinkResult> {
  const linkId = uuidv7();
  const token = named ?? newInviteToken();
  const tokenHash = hashInviteToken(token);
  const expiresAt = now + policy.ttlMs;
  return control.withWriteRetry(async () => {
    const scope = await readGroupScope(control, actor, groupId);
    if (scope === undefined || !mayManageLinks(scope))
      return { kind: "not_authorized" };
    if (named !== undefined) {
      const made = await namedLink(control, groupId, named);
      if (made === "taken") return { kind: "not_authorized" };
      if (made !== undefined) return made;
    }
    // A token another write took meanwhile inserts nothing; the retry reads it as above.
    const result = await sql`INSERT INTO group_invite_links
      (id, group_id, created_by, token_hash, created_at, expires_at, max_uses)
      SELECT ${linkId}, ${groupId}, ${actor}, ${tokenHash}, ${now}, ${expiresAt}, ${policy.maxUses}
      WHERE EXISTS (SELECT 1 FROM groups WHERE id = ${groupId} AND access_epoch = ${scope.access_epoch})
        AND ${seatsOpen(groupId)}
        AND NOT EXISTS (SELECT 1 FROM group_invite_links WHERE token_hash = ${tokenHash})`.execute(
      control.db,
    );
    if (result.numAffectedRows !== 1n) {
      if (await seatsFull(control, groupId)) return { kind: "seat_limit" };
      throw new AppError("conflict", {});
    }
    return {
      kind: "created",
      linkId,
      token,
      expiresAt,
      maxUses: policy.maxUses,
    };
  }, signal);
}

/**
 * One page of a group's links that can still admit people by time or by
 * revocation (not revoked, not expired), newest first, for the owner or an
 * admin. A link that has admitted `maxUses` people is listed as full.
 */
async function listInviteLinks(
  control: ControlDb,
  actor: string,
  groupId: string,
  page: r<GroupsPage>,
  now: number,
): Promise<ListInviteLinksResult> {
  const scope = await readGroupScope(control, actor, groupId);
  if (
    scope === undefined ||
    scope.status === "expired" ||
    scope.role === "member"
  )
    return { kind: "not_authorized" };
  let query = control.db
    .selectFrom("group_invite_links as link")
    .select([
      "link.id",
      "link.created_at",
      "link.expires_at",
      "link.max_uses",
      sql<number>`(SELECT count(*) FROM group_link_joins WHERE link_id = link.id)`.as(
        "uses",
      ),
    ])
    .where("link.group_id", "=", groupId)
    .where("link.revoked_at", "is", null)
    .where("link.expires_at", ">", now)
    .orderBy("link.id", "desc")
    .limit(page.limit + 1);
  if (page.after !== undefined) query = query.where("link.id", "<", page.after);
  const rows = await query.execute();
  const items = rows.slice(0, page.limit).map((row) => ({
    linkId: row.id,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    maxUses: row.max_uses,
    uses: Number(row.uses),
  }));
  return {
    kind: "listed",
    items,
    next: rows.length > page.limit ? items.at(-1)!.linkId : null,
  };
}

/** Revokes a link for the owner or an admin: nobody joins with it afterwards; members it admitted stay. */
function revokeInviteLink(
  control: ControlDb,
  actor: string,
  groupId: string,
  linkId: string,
  now: number,
  signal: AbortSignal,
): Promise<RevokeInviteResult> {
  return control.withWriteRetry(async () => {
    const scope = await readGroupScope(control, actor, groupId);
    if (
      scope === undefined ||
      scope.status === "expired" ||
      scope.role === "member"
    )
      return { kind: "not_authorized" };
    const result = await sql`UPDATE group_invite_links SET revoked_at = ${now}
      WHERE id = ${linkId} AND group_id = ${groupId} AND revoked_at IS NULL`.execute(
      control.db,
    );
    return { kind: result.numAffectedRows === 1n ? "revoked" : "existing" };
  }, signal);
}

/** The link queries, each stamped with the clock's time and made with the policy's lifetime and cap. */
export function createInviteLinkQueries(
  control: ControlDb,
  clock: Clock,
  policy: r<LinkPolicy>,
) {
  return {
    createInviteLink: (
      actor: string,
      groupId: string,
      signal: AbortSignal,
      token?: string,
    ) =>
      createInviteLink(
        control,
        actor,
        groupId,
        clock.now(),
        policy,
        signal,
        token,
      ),
    listInviteLinks: (actor: string, groupId: string, page: r<GroupsPage>) =>
      listInviteLinks(control, actor, groupId, page, clock.now()),
    revokeInviteLink: (
      actor: string,
      groupId: string,
      linkId: string,
      signal: AbortSignal,
    ) => revokeInviteLink(control, actor, groupId, linkId, clock.now(), signal),
  };
}
