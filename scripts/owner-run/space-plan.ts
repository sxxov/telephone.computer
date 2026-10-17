import type { PlanId } from "@common/contracts/plans";
import type { ControlDb } from "@server/common/control-db/client";
import { changeStatements } from "@server/common/control-db/queries/changes";
import { funds } from "@server/common/control-db/queries/store-funding";
import { AppError } from "@server/common/platform/errors";
import { sql } from "kysely";
import type { GrantTerms } from "./grant";

// Changes an existing Space's plan and terms in place (BP-06, C134, `scripts/grant-pilot.ts --group-id`): the
// operator's way to give an enterprise Space more seats or messages, or to move a Space funded by a grant to
// another plan, without a new Space. It writes the Space's entitlement, which every limit reads (seats, monthly
// messages), and the grant that funds it, so the two agree. A Space funded by a store subscription is refused:
// its terms follow the store's events, which would overwrite the change. The Space's usage row follows the
// entitlement at its next use, as for a store upgrade, and each member's change feed learns of the change (C120)
// so the apps read the Space's plan again and parked work resumes. Nothing here reads or writes message content,
// and nothing printed names the Space or a person.

type SpacePlanResult =
  | {
      kind: "changed" | "unchanged";
      groupId: string;
      plan: PlanId;
      seats: number;
      monthlyMessages: number;
      members: number;
      /** Members beyond the seats (a downgrade keeps them; joins stay refused until the count is under). */
      overSeats: number;
    }
  | { kind: "no_space" }
  | { kind: "store_funded" };

/** The Space's entitlement is funded by an operator grant, and no store subscription funds it: its terms are the operator's. */
const OPERATOR_FUNDED = sql<boolean>`(e.source = 'operator' AND NOT EXISTS (
  SELECT 1 FROM store_subscriptions AS sub WHERE ${funds(sql`e.group_id`)}))`;

/**
 * Gives a live Space the terms, in one batch the control DB runs as one write. The statements decide inside it: they
 * change rows only for an operator-funded Space whose terms differ, so a repeat writes nothing, a store-funded or
 * missing Space is left alone, and two operators racing end in the last one's terms.
 */
export async function changeSpacePlan(
  control: ControlDb,
  groupId: string,
  terms: r<GrantTerms>,
  now: number,
): Promise<SpacePlanResult> {
  const differs = sql<boolean>`((e.plan, e.seats, e.monthly_messages)
    IS NOT (${terms.plan}, ${terms.seats}, ${terms.monthlyMessages}))`;
  const live = sql`SELECT 1 FROM entitlements AS e JOIN groups AS g ON g.id = e.group_id
    WHERE e.group_id = ${groupId} AND g.deleted_at IS NULL`;
  const changing = sql<boolean>`EXISTS (${live} AND ${OPERATOR_FUNDED} AND ${differs})`;
  const results = await control.batch([
    sql`SELECT ${OPERATOR_FUNDED} AS operator_funded, ${differs} AS differs
      FROM entitlements AS e JOIN groups AS g ON g.id = e.group_id
      WHERE e.group_id = ${groupId} AND g.deleted_at IS NULL`,
    // Before the update, which they read: every member's feed names the Space.
    ...changeStatements({
      kind: "group_entitlement",
      recipients: sql`SELECT member.tenant_id AS user_id, member.group_id AS subject_id
        FROM group_members AS member WHERE member.group_id = ${groupId} AND ${changing}`,
      when: sql<boolean>`1`,
      now,
    }),
    sql`UPDATE pilot_grants SET plan = ${terms.plan}, seats = ${terms.seats},
        monthly_messages = ${terms.monthlyMessages}
      WHERE id = (SELECT grant_id FROM entitlements WHERE group_id = ${groupId}) AND ${changing}`,
    sql`UPDATE entitlements SET plan = ${terms.plan}, seats = ${terms.seats},
        monthly_messages = ${terms.monthlyMessages}
      WHERE group_id = ${groupId} AND ${changing}`,
    sql`SELECT e.plan, e.seats, e.monthly_messages,
        (SELECT count(*) FROM group_members WHERE group_id = e.group_id) AS members
      FROM entitlements AS e WHERE e.group_id = ${groupId}`,
  ]);
  // libSQL batch erases result types; the first statement selects these two integers, the last four columns.
  const before = results[0]?.rows[0] as
    { operator_funded: unknown; differs: unknown } | undefined;
  if (before === undefined) return { kind: "no_space" };
  if (Number(before.operator_funded) !== 1) return { kind: "store_funded" };
  const after = results.at(-1)?.rows[0] as
    | {
        plan: PlanId;
        seats: unknown;
        monthly_messages: unknown;
        members: unknown;
      }
    | undefined;
  if (after === undefined) throw new AppError("space_plan_unreadable", {});
  const seats = Number(after.seats);
  const members = Number(after.members);
  return {
    kind: Number(before.differs) === 1 ? "changed" : "unchanged",
    groupId,
    plan: after.plan,
    seats,
    monthlyMessages: Number(after.monthly_messages),
    members,
    overSeats: Math.max(0, members - seats),
  };
}
