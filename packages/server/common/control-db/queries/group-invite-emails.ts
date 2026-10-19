import { sql } from "kysely";
import type { ControlDb } from "../client";

/** What an invite email says, read when its job runs: never logged. */
export type InviteEmailFacts = {
  email: string;
  spaceName: string;
  inviterName: string | null;
  /** The round of the invite (its `created_at`): a renewed invite is a new round with a new email. */
  sentAt: number;
};

/**
 * The invite a `send_invite_email` job emails (C137), while it still waits for its answer in a paid Space and this
 * round of it has not been emailed; undefined otherwise (answered, revoked, expired, renewed since, or emailed).
 */
export async function readInviteForEmail(
  control: ControlDb,
  invitationId: string,
  sentAt: number,
  now: number,
): Promise<InviteEmailFacts | undefined> {
  const row = await control.db
    .selectFrom("group_invitations as invitation")
    .innerJoin("groups", "groups.id", "invitation.group_id")
    .leftJoin("user as inviter", "inviter.id", "invitation.invited_by")
    .select([
      "invitation.email",
      "invitation.created_at",
      "groups.name",
      "inviter.name as inviter_name",
    ])
    .where("invitation.id", "=", invitationId)
    .where("invitation.created_at", "=", sentAt)
    .where("invitation.emailed_at", "is", null)
    .where(
      sql<boolean>`invitation.consumed_at IS NULL AND invitation.revoked_at IS NULL
        AND invitation.declined_at IS NULL AND invitation.expires_at > ${now}
        AND groups.status IN ('provisioning', 'active') AND groups.deleted_at IS NULL`,
    )
    .executeTakeFirst();
  if (row === undefined) return undefined;
  return {
    email: row.email,
    spaceName: row.name,
    inviterName:
      row.inviter_name === null || row.inviter_name === ""
        ? null
        : row.inviter_name,
    sentAt: row.created_at,
  };
}

/** Records that this round of the invite was emailed; a round renewed since keeps its own mark. */
export async function markInviteEmailed(
  control: ControlDb,
  invitationId: string,
  sentAt: number,
  now: number,
  signal: AbortSignal,
): Promise<void> {
  await control.withWriteRetry(
    () =>
      control.run(
        control.db
          .updateTable("group_invitations")
          .set({ emailed_at: now })
          .where("id", "=", invitationId)
          .where("created_at", "=", sentAt)
          .where("emailed_at", "is", null),
      ),
    signal,
  );
}
