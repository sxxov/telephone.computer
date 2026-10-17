import { sql, type RawBuilder } from "kysely";
import {
  calendarMonth,
  historyAllowance,
  periodOf,
  type SpaceRef,
} from "./space-usage";

/**
 * Whether a Space's history may go on, as queued and running history jobs see it (BP-04, C134). It reads what is
 * committed, never what is reserved, so a run is not held back by its own reservation, and a Space that has no usage
 * row yet in the period has spent nothing. History is closed to a member when:
 * - the member paused their own history in the Space (`group_members.history_paused_at`), or
 * - the import gift is spent and the quota can take no more history: it has none left, or history has already spent
 *   its allowance (its share of the plan's messages, or all of them once the Space continued).
 * Live work is never closed by this: it runs while the quota has messages left.
 */

type Ref = r<RawBuilder<string | null>>;

/** The member paused their own history in the Space. */
export function memberPaused(group: SpaceRef, tenant: SpaceRef) {
  const ref = (value: SpaceRef) =>
    typeof value === "string" ? sql<string>`${value}` : value;
  return sql<boolean>`EXISTS (SELECT 1 FROM group_members AS m WHERE m.group_id = ${ref(group)}
    AND m.tenant_id = ${ref(tenant)} AND m.history_paused_at IS NOT NULL)`;
}

/**
 * The Space's gift is spent and its committed quota holds no more history in the period that starts at `start`. The plan's
 * messages are the entitlement's, so an upgrade or a downgrade counts before the period's row follows it.
 */
function spaceClosed(group: Ref, start: r<RawBuilder<number | null>>) {
  const quota = sql<number>`coalesce((SELECT e.monthly_messages FROM entitlements AS e WHERE e.group_id = u.group_id), u.quota)`;
  return sql<boolean>`(coalesce((SELECT g.total - g.used FROM space_gifts AS g WHERE g.group_id = ${group}), 0) <= 0
    AND EXISTS (SELECT 1 FROM space_usage AS u WHERE u.group_id = ${group} AND u.period_start = ${start}
      AND NOT (${quota} - u.live_messages - u.history_messages + u.gift_used > 0
        AND u.history_messages - u.gift_used < ${historyAllowance("u", quota)})))`;
}

/**
 * Why a history job without a machine waits on its Space (the stream ticket says so): 1 when the member's own pause
 * holds it, 2 when the Space's history is closed, 0 when neither (it waits for a machine).
 */
export function historyHold(alias: string, now: number): RawBuilder<number> {
  const column = (name: string) => sql.ref<string | null>(`${alias}.${name}`);
  const group = column("group_id");
  const { start } = periodOf(group, calendarMonth(now));
  return sql<number>`(CASE WHEN ${column("kind")} <> 'history' OR ${group} IS NULL THEN 0
    WHEN ${memberPaused(group, column("tenant_id"))} THEN 1
    WHEN ${spaceClosed(group, start)} THEN 2 ELSE 0 END)`;
}

/**
 * A job row (`alias`) may be assigned a machine, may go on after its window and may stream: true for every job but a
 * history job whose Space or member has history closed. A job already running finishes its current window, then its
 * heartbeat tells it to yield.
 */
export function historyOpen(alias: string, now: number): RawBuilder<boolean> {
  return sql<boolean>`${historyHold(alias, now)} = 0`;
}

/** When the Space's current period ends: the usage row's end, else the entitlement's, else the calendar month's. */
export function periodEnd(group: Ref, now: number): RawBuilder<number> {
  const month = calendarMonth(now);
  const { start } = periodOf(group, month);
  return sql<number>`coalesce(
    (SELECT u.period_end FROM space_usage AS u WHERE u.group_id = ${group} AND u.period_start = ${start}),
    (SELECT e.period_end FROM entitlements AS e WHERE e.group_id = ${group}), ${month.end})`;
}
