import type {
  GroupsPage,
  InviteMembers,
  InviteMembersResult,
  JoinGroup,
  JoinGroupResult,
  ListGroupInvitationsResult,
  RevokeInviteResult,
} from "@common/contracts/http/groups";
import { AppError } from "@server/common/platform/errors";
import type { Clock } from "@server/common/platform/clock";
import { uuidv7 } from "@server/common/platform/ids";
import { sql, type RawBuilder } from "kysely";
import type { ControlDb } from "../client";
import { commitGroupJoin } from "./group-join";
import { readLinkCredential } from "./group-link-join";
import { readGroupScope } from "./group-members";
import type { GroupProvisioning } from "./group-provisioning";
import { seatsFull, seatsOpen } from "./group-seats";
import { hashInviteToken } from "./invite-tokens";
import { prepareEnqueueMany, readEnqueueResults } from "./jobs-enqueue";
import type { EnqueueInput, EnqueueResult } from "./jobs-types";

/**
 * The invite emails' job (C137): `prepare` makes the `send_invite_email` job of one round of an invite (its id and
 * when it was sent), and `notify` tells the job runner once the batch committed. Absent when no email provider
 * is set: the invites still show in the invitee's app.
 */
export type InviteEmails = {
  prepare: (invitationId: string, sentAt: number) => r<EnqueueInput>;
  notify: (prepared: r<EnqueueInput>, result: r<EnqueueResult>) => void;
};

type Scope = NonNullable<Awaited<ReturnType<typeof readGroupScope>>>;

/** The owner, or an admin inviting a member, of a Space that can still admit people. */
function mayInvite(scope: r<Scope>, role: "admin" | "member"): boolean {
  return (
    scope.status !== "expired" &&
    scope.status !== "paused" &&
    scope.active === 1 &&
    scope.role !== "member" &&
    (role === "member" || scope.role === "owner")
  );
}

/**
 * Invites each address to a Space for its owner or an admin, in one batch (C137). The invite is matched to the
 * address the invitee signs in with, and, when an email provider is set, the batch also enqueues one
 * `send_invite_email` job per invite, so an invite is never written without its email or emailed without being
 * written. Inviting an address again renews its invite: a new expiry and role, a new email, and any earlier answer
 * cleared. A Space whose members already fill its plan's seats (C134) invites
 * nobody: the seat count is part of the statement, so a join or a downgrade between the read and the write is not
 * missed. Pending invites hold no seat; accepting one takes a seat and checks again.
 */
/** The ids of the invites the batch writes: an address invited before keeps its invite's id. */
async function inviteIds(
  control: ControlDb,
  groupId: string,
  addresses: readonly string[],
): Promise<readonly string[]> {
  const known = new Map(
    (
      await control.db
        .selectFrom("group_invitations")
        .select(["id", "email"])
        .where("group_id", "=", groupId)
        .where("email", "in", addresses)
        .execute()
    ).map((row) => [row.email, row.id]),
  );
  return addresses.map((email) => known.get(email) ?? uuidv7());
}

type InviteRound = {
  groupId: string;
  actor: string;
  role: "admin" | "member";
  now: number;
  expiresAt: number;
};

/** The statement that writes (or renews) each invite while `admitted` holds, returning the rows it wrote. */
function writeInvites(
  round: r<InviteRound>,
  addresses: readonly string[],
  ids: readonly string[],
  admitted: r<RawBuilder<boolean>>,
) {
  const rows = sql.join(
    addresses.map((email, index) => sql`(${ids[index]!}, ${email})`),
  );
  return sql<{ id: string; email: string }>`
    WITH invited (id, email) AS (VALUES ${rows})
    INSERT INTO group_invitations (id, group_id, invited_by, email, role, created_at, expires_at)
    SELECT invited.id, ${round.groupId}, ${round.actor}, invited.email, ${round.role}, ${round.now}, ${round.expiresAt}
    FROM invited WHERE ${admitted}
    ON CONFLICT (group_id, email) DO UPDATE SET invited_by = excluded.invited_by, role = excluded.role,
      created_at = excluded.created_at, expires_at = excluded.expires_at, consumed_by = NULL,
      consumed_at = NULL, revoked_at = NULL, declined_at = NULL, emailed_at = NULL
    RETURNING id, email`;
}

type Enqueued = { prepared: r<EnqueueInput>; result: EnqueueResult };

/** The invites written and the email jobs enqueued with them, or why nothing was written. */
type InviteWrite =
  | {
      kind: "written";
      rows: readonly { id: string; email: string }[];
      jobs: readonly Enqueued[];
    }
  | { kind: "not_authorized" | "seat_limit" };

async function writeRound(
  control: ControlDb,
  round: r<InviteRound>,
  addresses: readonly string[],
  emails: r<InviteEmails> | null,
): Promise<InviteWrite> {
  const scope = await readGroupScope(control, round.actor, round.groupId);
  if (scope === undefined || !mayInvite(scope, round.role))
    return { kind: "not_authorized" };
  const ids = await inviteIds(control, round.groupId, addresses);
  const admitted = sql<boolean>`EXISTS (SELECT 1 FROM groups WHERE id = ${round.groupId}
    AND access_epoch = ${scope.access_epoch}) AND ${seatsOpen(round.groupId)}`;
  const jobs =
    emails === null ? [] : ids.map((id) => emails.prepare(id, round.now));
  const results = await control.batch([
    writeInvites(round, addresses, ids, admitted).compile(control.db),
    ...(jobs.length === 0 ? [] : prepareEnqueueMany(control, jobs, admitted)),
  ]);
  const rows = results[0]!.rows as readonly { id: string; email: string }[];
  if (rows.length !== addresses.length) {
    if (rows.length === 0 && (await seatsFull(control, round.groupId)))
      return { kind: "seat_limit" };
    throw new AppError("conflict", {});
  }
  const enqueued =
    jobs.length === 0
      ? []
      : readEnqueueResults(
          { jobs: jobs.map((job) => job.job), maxQueuedJobs: 0 },
          results.slice(1),
        );
  return {
    kind: "written",
    rows,
    jobs: enqueued.map((result, index) => ({ prepared: jobs[index]!, result })),
  };
}

export async function inviteMembers(
  control: ControlDb,
  actor: string,
  groupId: string,
  input: r<InviteMembers>,
  now: number,
  ttlMs: number,
  emails: r<InviteEmails> | null,
  signal: AbortSignal,
): Promise<InviteMembersResult> {
  const addresses = [...new Set(input.emails)];
  const round = {
    groupId,
    actor,
    role: input.role,
    now,
    expiresAt: now + ttlMs,
  };
  const write = await control.withWriteRetry(
    () => writeRound(control, round, addresses, emails),
    signal,
  );
  if (write.kind !== "written") return { kind: write.kind };
  // The runner hears of the email jobs once the batch that made them committed.
  for (const job of write.jobs) emails?.notify(job.prepared, job.result);
  return {
    kind: "invited",
    invitations: write.rows.map((row) => ({
      invitationId: row.id,
      email: row.email,
      expiresAt: round.expiresAt,
    })),
  };
}

/**
 * One page of a Space's invites nobody has answered that have not expired or been revoked, newest first, for its
 * owner or an admin: the list the invite page shows, each with its remove button.
 */
export async function listGroupInvitations(
  control: ControlDb,
  actor: string,
  groupId: string,
  page: r<GroupsPage>,
  now: number,
): Promise<ListGroupInvitationsResult> {
  const scope = await readGroupScope(control, actor, groupId);
  if (scope === undefined || scope.role === "member")
    return { kind: "not_authorized" };
  const after = page.after;
  const rows = await control.db
    .selectFrom("group_invitations")
    .select(["id", "email", "role", "expires_at"])
    .where("group_id", "=", groupId)
    .where("consumed_at", "is", null)
    .where("revoked_at", "is", null)
    .where("declined_at", "is", null)
    .where("expires_at", ">", now)
    .$if(after !== undefined, (query) => query.where("id", "<", after!))
    .orderBy("id", "desc")
    .limit(page.limit + 1)
    .execute();
  const items = rows.slice(0, page.limit);
  return {
    kind: "listed",
    items: items.map((row) => ({
      invitationId: row.id,
      email: row.email,
      role: row.role,
      expiresAt: row.expires_at,
    })),
    next: rows.length > page.limit ? items.at(-1)!.id : null,
  };
}

/** Joins a Space by an invite link's token; invites are accepted by id (`group-invite-answers.ts`). */
export function joinGroup(
  control: ControlDb,
  actor: string,
  input: r<JoinGroup>,
  clock: Clock,
  requiredSchemaVersion: number,
  provisioning: r<GroupProvisioning>,
  signal: AbortSignal,
): Promise<JoinGroupResult> {
  const tokenHash = hashInviteToken(input.token);
  return commitGroupJoin(
    control,
    actor,
    async (now) =>
      (await readLinkCredential(control, actor, tokenHash, now)) ?? {
        kind: "invalid_invitation",
      },
    clock,
    requiredSchemaVersion,
    provisioning,
    signal,
  );
}

export function revokeInvite(
  control: ControlDb,
  actor: string,
  groupId: string,
  invitationId: string,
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
    const invitation = await control.db
      .selectFrom("group_invitations")
      .select("role")
      .where("id", "=", invitationId)
      .where("group_id", "=", groupId)
      .executeTakeFirst();
    if (invitation?.role === "admin" && scope.role !== "owner")
      return { kind: "not_authorized" };
    const results = await control.batch([
      control.db
        .updateTable("group_invitations")
        .set({ revoked_at: now })
        .where("id", "=", invitationId)
        .where("group_id", "=", groupId)
        .where("revoked_at", "is", null)
        .where("consumed_at", "is", null)
        .where(
          sql<boolean>`EXISTS (SELECT 1 FROM groups WHERE id = ${groupId} AND access_epoch = ${scope.access_epoch})`,
        ),
      control.db
        .selectFrom("groups")
        .select("access_epoch")
        .where("id", "=", groupId),
    ]);
    if (Number(results[1]?.rows[0]?.access_epoch) !== scope.access_epoch)
      throw new AppError("conflict", {});
    return { kind: results[0]!.rowsAffected > 0 ? "revoked" : "existing" };
  }, signal);
}
