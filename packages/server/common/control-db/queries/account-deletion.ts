import type { DeleteAccountResult } from "@common/contracts/http/account";
import { AppError } from "@server/common/platform/errors";
import { sql } from "kysely";
import type { ControlDb } from "../client";
import { revokeAllDevices } from "./devices";
import { groupDeletionStatements } from "./group-deletion";
import { changeStatements } from "./changes";
import { closeRequestStatement } from "./store-closing";

/** The tombstone's email: not an address, so no sign-in or invitation can name it. */
const TOMBSTONE_EMAIL_PREFIX = "deleted:";

/**
 * Whether the provider's subject is one of the user's linked sign-in accounts: the pair a sign-in with that
 * provider records (P3-16). A deletion is confirmed only with the subject the signed-in user signed in with.
 */
export async function hasProviderAccount(
  control: ControlDb,
  userId: string,
  provider: string,
  subject: string,
): Promise<boolean> {
  const row = await control.db
    .selectFrom("account")
    .select("id")
    .where("userId", "=", userId)
    .where("providerId", "=", provider)
    .where("accountId", "=", subject)
    .executeTakeFirst();
  return row !== undefined;
}

/** How many confirmations of a deletion a user may attempt, and how long they are refused after the last. */
type AttemptPolicy = { maxAttempts: number; lockMs: number };

/**
 * Takes one attempt to confirm the user's account deletion, before the
 * identity token is checked, in one statement: it counts the attempt and, when it is
 * the last the window allows, starts the lock, but only while no lock is
 * running, so replicas and restarts share the count and cannot race past the
 * limit. A lock that has run out starts a new window. A successful deletion
 * resets the count with the tombstone. Attempts, not failures, are counted:
 * the only attempt that is not refused deletes the account.
 */
export async function takeDeletionAttempt(
  control: ControlDb,
  userId: string,
  now: number,
  policy: r<AttemptPolicy>,
  signal: AbortSignal,
): Promise<{ kind: "taken" } | { kind: "locked"; retryAfterSeconds: number }> {
  // The update only runs while no lock is running, so a lock that is set at all has run out.
  const count = sql`CASE WHEN deletion_locked_until IS NOT NULL THEN 1 ELSE deletion_failures + 1 END`;
  const results = await control.withWriteRetry(
    () =>
      control.batch([
        sql`UPDATE "user" SET deletion_failures = ${count},
            deletion_locked_until = CASE WHEN ${count} >= ${policy.maxAttempts}
              THEN ${now + policy.lockMs} ELSE NULL END
          WHERE id = ${userId} AND deleted_at IS NULL
            AND (deletion_locked_until IS NULL OR deletion_locked_until <= ${now})
          RETURNING deletion_failures`,
        sql`SELECT deletion_locked_until AS locked_until FROM "user" WHERE id = ${userId}`,
      ]),
    signal,
  );
  const lockedUntil = Number(results[1]!.rows[0]?.locked_until ?? 0);
  if (results[0]!.rows.length > 0 || lockedUntil <= now)
    return { kind: "taken" };
  return {
    kind: "locked",
    retryAfterSeconds: Math.ceil((lockedUntil - now) / 1000),
  };
}

/**
 * Deletes a user's account in one batch at any size (P3-15, C19), the moment
 * they confirm. Their devices are revoked and every session ends (the P3-14
 * path, so the relay sweep removes their push registrations); the groups they
 * own are deleted for their members and disposed by the reaper; they leave
 * every other group, each of which advances its access epoch so its cached
 * suggestions stop being served, and their assignments go; each remaining
 * member's feed gets `group_members` and `group_chats` entries; queued jobs
 * are cancelled; their Google Play subscriptions are marked to be closed at
 * the store (P3-22); invitations to their address and their linked sign-in
 * accounts go; and the user row becomes a tombstone with no name or
 * email. Everything else the user's id names (their database, chats, history,
 * cache rows, usage) is erased by the erasure sweep from `deleted_at` on
 * (`account-erasure.ts`). A repeat changes nothing.
 */
export async function deleteAccount(
  control: ControlDb,
  userId: string,
  now: number,
  signal: AbortSignal,
): Promise<Extract<DeleteAccountResult, { kind: "deleted" | "existing" }>> {
  // Evaluated by every statement before the tombstone update, which comes last in the same transaction.
  const live = sql<boolean>`EXISTS (SELECT 1 FROM "user" WHERE id = ${userId} AND deleted_at IS NULL)`;
  const email = sql`(SELECT email FROM "user" WHERE id = ${userId})`;
  const owned = sql`SELECT groups.id FROM groups
    JOIN group_members AS owner ON owner.group_id = groups.id
      AND owner.tenant_id = ${userId} AND owner.role = 'owner'
    WHERE groups.deleted_at IS NULL AND ${live}`;
  const joined = sql`SELECT member.group_id FROM group_members AS member
    JOIN groups ON groups.id = member.group_id
    WHERE member.tenant_id = ${userId} AND member.role <> 'owner'
      AND groups.deleted_at IS NULL AND ${live}`;
  return control.withWriteRetry(async () => {
    const results = await control.batch([
      ...groupDeletionStatements(owned, now, userId),
      // The members who stay learn the user left their group and its chats changed (C120).
      ...(["group_members", "group_chats"] as const).flatMap((kind) =>
        changeStatements({
          kind,
          recipients: sql`SELECT tenant_id AS user_id, group_id AS subject_id
            FROM group_members WHERE tenant_id <> ${userId} AND group_id IN (${joined})`,
          when: sql<boolean>`1`,
          now,
        }),
      ),
      sql`UPDATE groups SET access_epoch = access_epoch + 1 WHERE id IN (${joined})`,
      sql`DELETE FROM group_assignments WHERE owner_tenant_id = ${userId} AND ${live}`,
      sql`DELETE FROM group_members WHERE tenant_id = ${userId} AND ${live}`,
      ...revokeAllDevices(userId, now, live),
      sql`UPDATE jobs SET state = 'cancelled', updated_at = ${now}
        WHERE tenant_id = ${userId} AND state IN ('queued', 'failed_retryable') AND ${live}`,
      // Invitations the user accepted or received, and the pending ones they sent, name an address.
      sql`DELETE FROM group_invitations WHERE ${live} AND (consumed_by = ${userId}
        OR (invited_by = ${userId} AND consumed_at IS NULL)
        OR lower(email) = lower(${email}))`,
      // Invite links the user made, and the record that a link admitted them, name their account.
      sql`DELETE FROM group_link_joins WHERE ${live} AND (tenant_id = ${userId}
        OR link_id IN (SELECT id FROM group_invite_links WHERE created_by = ${userId}))`,
      sql`DELETE FROM group_invite_links WHERE ${live} AND created_by = ${userId}`,
      // A Google Play subscription of the user's stops charging them: the sweep closes it at the store.
      closeRequestStatement(userId, now, live),
      sql`DELETE FROM verification WHERE ${live}
        AND (identifier = ${email} OR value = ${userId})`,
      sql`DELETE FROM account WHERE "userId" = ${userId} AND ${live}`,
      sql`UPDATE "user" SET deleted_at = ${now}, email = ${TOMBSTONE_EMAIL_PREFIX} || id,
          name = '', image = NULL, "emailVerified" = 0,
          deletion_failures = 0, deletion_locked_until = NULL,
          "updatedAt" = ${new Date(now).toISOString()}
        WHERE id = ${userId} AND deleted_at IS NULL`,
      sql`SELECT deleted_at IS NOT NULL AS deleted FROM "user" WHERE id = ${userId}`,
    ]);
    if (results.at(-2)!.rowsAffected > 0) return { kind: "deleted" };
    if (results.at(-1)!.rows[0]?.deleted) return { kind: "existing" };
    throw new AppError("account_missing", {});
  }, signal);
}
