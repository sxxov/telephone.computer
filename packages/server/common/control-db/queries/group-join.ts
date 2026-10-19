import type { JoinGroupResult } from "@common/contracts/http/groups";
import type { Clock } from "@server/common/platform/clock";
import { AppError } from "@server/common/platform/errors";
import { sql, type RawBuilder } from "kysely";
import type { ControlDb } from "../client";
import { CHANGED, changeStatements, groupRecipients } from "./changes";
import {
  provisioningAvailable,
  reserveGroupTenant,
  type GroupProvisioning,
  type ProvisioningEnqueue,
  tenantReady,
} from "./group-provisioning";
import { seatRoom } from "./group-seats";
import { prepareEnqueue, readEnqueueResult } from "./jobs-enqueue";

/**
 * What lets one person into a group, found by one of the two ways in: an invite
 * to their sign-in email (`group-invite-answers.ts`) or a Space invite link (`group-link-join.ts`).
 * Joining is the same either way: spend the credential, add the member, advance
 * the access epoch, tell every member, and reserve the member's tenant.
 */
export type JoinCredential = {
  groupId: string;
  /** The group's access epoch when the credential was read. */
  epoch: number;
  role: "admin" | "member";
  /** The credential is still good, read inside the join's batch. */
  admitted: RawBuilder<boolean>;
  /**
   * Spends the credential for the joiner when `admitted` and the joiner can be let in (`available`: their tenant
   * can be provisioned, and the Space has a seat for them); it changes one row exactly when it did.
   */
  spend: (available: RawBuilder<boolean>) => RawBuilder<unknown>;
  /** The joiner spent the credential in this batch. */
  spent: RawBuilder<boolean>;
};

/** Finds the credential at the time of the attempt, or says why there is none to spend. */
type JoinLookup = (now: number) => Promise<JoinCredential | JoinGroupResult>;

/**
 * One join at the clock's time: the lookup, then one batch that spends the
 * credential and makes the joiner a member. A race for the same credential
 * (revoking, the last use of a link, a second device) is decided in the batch,
 * and so is a race for the plan's last seat (`seat_limit`, C134): the seat is
 * counted in the statement that spends the credential, so the credential of a
 * person who finds the Space full is not spent.
 */
export async function commitGroupJoin(
  control: ControlDb,
  actor: string,
  lookup: JoinLookup,
  clock: Clock,
  requiredSchemaVersion: number,
  provisioning: r<GroupProvisioning>,
  signal: AbortSignal,
): Promise<JoinGroupResult> {
  const prepared = provisioning.prepare(actor);
  const result = await control.withWriteRetry(async () => {
    const now = clock.now();
    const found = await lookup(now);
    if ("kind" in found) return { outcome: found };
    const { groupId, epoch } = found;
    const statements = groupJoinStatements(
      actor,
      found,
      prepared,
      requiredSchemaVersion,
      now,
    );
    const results = await control.batch([
      ...prepareEnqueue(
        control,
        prepared,
        sql<boolean>`(${found.admitted}) AND ${seatRoom(groupId, actor)}
          AND NOT ${tenantReady(actor, requiredSchemaVersion)}`,
      ),
      ...statements.map((statement) => statement.compile(control.db)),
    ]);
    // Two enqueue statements, then the effects: spend, insert, epoch, two feed statements, state.
    const changed = results[3]!.rowsAffected > 0;
    const state = results[7]!.rows[0];
    const accessEpoch = Number(state?.access_epoch);
    if (accessEpoch !== epoch + (changed ? 1 : 0))
      throw new AppError("conflict", {});
    const enqueue = readEnqueueResult(prepared, results);
    if (results[2]!.rowsAffected === 0) {
      // A full Space is told first: it stays full until the owner acts, where a busy service clears by itself.
      if (state?.admitted === 1 && state.room !== 1)
        return { outcome: { kind: "seat_limit" as const } };
      if (state?.admitted === 1 && state.available !== 1)
        return { outcome: { kind: "capacity_exhausted" as const }, enqueue };
      return { outcome: { kind: "invalid_invitation" as const } };
    }
    return {
      outcome: {
        kind: changed ? ("joined" as const) : ("existing" as const),
        groupId,
        accessEpoch,
      },
      ...(enqueue.kind === "capacity_exhausted" ? {} : { enqueue }),
    };
  }, signal);
  if (result.enqueue !== undefined)
    provisioning.notify(prepared, result.enqueue);
  return result.outcome;
}

function groupJoinStatements(
  actor: string,
  credential: r<JoinCredential>,
  prepared: r<ProvisioningEnqueue>,
  requiredSchemaVersion: number,
  now: number,
) {
  const { groupId, epoch } = credential;
  const available = provisioningAvailable(
    actor,
    prepared,
    requiredSchemaVersion,
  );
  const room = seatRoom(groupId, actor);
  return [
    credential.spend(sql<boolean>`(${available}) AND ${room}`),
    sql`INSERT INTO group_members (group_id, tenant_id, role, joined_at)
      SELECT ${groupId}, ${actor}, ${credential.role}, ${now} WHERE changes() > 0
        AND EXISTS (SELECT 1 FROM groups WHERE id = ${groupId} AND access_epoch = ${epoch})
      ON CONFLICT (group_id, tenant_id) DO NOTHING`,
    sql`UPDATE groups SET access_epoch = access_epoch + 1 WHERE id = ${groupId}
      AND access_epoch = ${epoch} AND changes() > 0 RETURNING access_epoch`,
    // Every member, the new one included, learns the membership changed (C120).
    ...changeStatements({
      kind: "group_members",
      recipients: groupRecipients(groupId),
      when: CHANGED,
      now,
    }),
    sql`SELECT access_epoch, ${available} AS available, ${room} AS room, ${credential.admitted} AS admitted
      FROM groups WHERE id = ${groupId}`,
    reserveGroupTenant(actor, groupId, prepared, credential.spent),
  ];
}
