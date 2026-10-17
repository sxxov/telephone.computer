import { sql, type RawBuilder } from "kysely";
import { changeStatements } from "./changes";
import { funds, usable } from "./store-funding";

/** A statement that selects one column of group ids. */
type GroupIds = r<RawBuilder<unknown>>;

/**
 * Funding sources and plan terms (BP-01, C134). An entitlement carries what a Space has: its plan, seats, monthly
 * messages and billing period. Where they come from depends on who pays. An operator grant carries them from the
 * day it is issued. A store subscription keeps the terms of its latest verified event on its own row, and writes
 * them to the Spaces it funds here. Plans, seats, quotas and periods are read from the entitlement alone, so a
 * Stripe subscription for a business later is one more source of terms that writes the same columns, not a change
 * to what reads them.
 *
 * The terms the newest paying subscription of a Space gives, as one row for `entitlements` aliased `e`: when
 * several subscriptions fund one Space (a Play replacement beside the purchase it replaced) the latest event wins,
 * and a subscription that no longer pays gives none, so a lapsed Space keeps its last terms until it is paid again.
 */
function newestTerms(now: number) {
  return sql`SELECT sub.plan, sub.seats, sub.monthly_messages, sub.period_start, sub.period_end, 'store'
    FROM store_subscriptions AS sub WHERE ${funds(sql`e.group_id`)} AND ${usable(now)}
    ORDER BY sub.event_at DESC, sub.id DESC LIMIT 1`;
}

const COLUMNS = sql`plan, seats, monthly_messages, period_start, period_end, source`;
const HELD = sql`e.plan, e.seats, e.monthly_messages, e.period_start, e.period_end, e.source`;

/**
 * The batch part that gives the Spaces `affected` (those a store subscription funds) the terms of their newest
 * paying subscription, and the grant a paying subscription holds for a Space not yet created the terms of that
 * subscription. Each member of a Space whose terms change gets a `group_entitlement` entry (C120), so the app reads
 * its plan again. Applying an event twice, or two replicas applying it together, ends in the same rows.
 */
export function termsStatements(
  affected: GroupIds,
  mine: r<RawBuilder<unknown>>,
  now: number,
): readonly RawBuilder<unknown>[] {
  const changing = sql`SELECT e.group_id FROM entitlements AS e
    WHERE e.group_id IN (${affected}) AND EXISTS (${newestTerms(now)})
      AND (${HELD}) IS NOT (${newestTerms(now)})`;
  return [
    ...changeStatements({
      kind: "group_entitlement",
      recipients: sql`SELECT member.tenant_id AS user_id, member.group_id AS subject_id
        FROM group_members AS member WHERE member.group_id IN (${changing})`,
      when: sql<boolean>`1`,
      now,
    }),
    sql`UPDATE entitlements AS e SET (${COLUMNS}) = (${newestTerms(now)})
      WHERE e.group_id IN (${changing})`,
    sql`UPDATE pilot_grants SET (plan, seats, monthly_messages, period_start, period_end) = (
        SELECT sub.plan, sub.seats, sub.monthly_messages, sub.period_start, sub.period_end
        FROM store_subscriptions AS sub WHERE sub.grant_id = pilot_grants.id)
      WHERE consumed_group_id IS NULL AND id IN (
        SELECT sub.grant_id FROM store_subscriptions AS sub
        WHERE ${mine} AND sub.grant_id IS NOT NULL AND ${usable(now)})`,
  ];
}
