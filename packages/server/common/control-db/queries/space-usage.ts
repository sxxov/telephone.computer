import {
  HISTORY_QUOTA_SHARE_PERCENT,
  IMPORT_GIFT_PER_SEAT,
} from "@common/contracts/limits";
import { sql, type RawBuilder } from "kysely";
import { changeStatements } from "./changes";

/**
 * Message usage per Space (BP-03, C134). A message counts when it is in a committed ingest window the Space funds
 * (C48), per Space and billing period. Work reserves its messages when it is enqueued and settles them when its
 * window commits, so two requests never spend the same message and a failed job gives its messages back.
 *
 * - `space_usage`: one row per Space and period, made at the Space's first use in it, holding the quota (it follows
 *   the entitlement, so an upgrade raises it) and the messages committed. History drinks the import gift first.
 * - `space_gifts`: the Space's one-time import gift (`IMPORT_GIFT_PER_SEAT` per seat), credited with its first
 *   entitlement and spent by history only.
 * - `usage_reservations`: what a job, or a whole history run, holds and has not settled. Reserved messages are the
 *   sum of these rows, so a settled or released reservation cannot leave a stale total behind.
 * - `usage_commits`: one row per committed window, so a replayed commit counts once.
 *
 * History spends at most the gift plus `HISTORY_QUOTA_SHARE_PERCENT` of the quota (BP-04) unless the Space chose to
 * continue for the rest of the period: a run reserves only that much, so the rest stays for live messages, and once
 * history has spent it new history work is refused and queued history work waits (history-gate.ts).
 *
 * Every statement below is for the caller's batch and decides inside it: the control DB runs one write at a time,
 * so a reservation sees every earlier one and two replicas cannot spend the last message twice. Nothing here reads
 * the clock or the store: the period is the entitlement's own (a store billing period), or the UTC calendar month
 * for an operator grant, which has none.
 */

/** A Space, as a group id or an expression for one. */
export type SpaceRef = string | r<RawBuilder<string | null>>;

/** A billing period or calendar month, in epoch milliseconds: `[start, end)`. */
export type UsagePeriod = { start: number; end: number };

/** The UTC calendar month holding `now`: the period of an entitlement that carries none (an operator grant). */
export function calendarMonth(now: number): UsagePeriod {
  const at = new Date(now);
  const year = at.getUTCFullYear();
  const month = at.getUTCMonth();
  return { start: Date.UTC(year, month, 1), end: Date.UTC(year, month + 1, 1) };
}

export type Row = {
  group: r<RawBuilder<string | null>>;
  start: r<RawBuilder<number | null>>;
};

function groupOf(group: SpaceRef): r<RawBuilder<string | null>> {
  return typeof group === "string" ? sql<string>`${group}` : group;
}

/**
 * The Space's current period: a store entitlement's billing period (it stays on it until the store reports the
 * renewal, so a late notice never grants a free month), or the calendar month. One definition for every statement.
 */
export function periodOf(group: SpaceRef, month: r<UsagePeriod>): Row {
  const ref = groupOf(group);
  return {
    group: ref,
    start: sql<
      number | null
    >`(SELECT coalesce(e.period_start, ${month.start}) FROM entitlements AS e WHERE e.group_id = ${ref})`,
  };
}

/** Messages the quota can still take in the period: its quota less what is committed and reserved (may be negative). */
function quotaLeft(row: r<Row>) {
  return sql<number>`coalesce((SELECT u.quota - u.live_messages - u.history_messages + u.gift_used
      - (SELECT coalesce(sum(held.quota_messages), 0) FROM usage_reservations AS held
        WHERE held.group_id = u.group_id AND held.period_start = u.period_start)
    FROM space_usage AS u WHERE u.group_id = ${row.group} AND u.period_start = ${row.start}), 0)`;
}

/** Messages of the import gift not yet spent or reserved. */
function giftLeft(group: r<RawBuilder<string | null>>) {
  return sql<number>`coalesce((SELECT g.total - g.used
      - (SELECT coalesce(sum(held.gift_messages), 0) FROM usage_reservations AS held
        WHERE held.group_id = g.group_id)
    FROM space_gifts AS g WHERE g.group_id = ${group}), 0)`;
}

/**
 * The most history may spend of the quota in a period: its share of the plan's messages, or all of them once the Space
 * chose to continue. `u` is the alias of the period's `space_usage` row; `quota` is the plan's messages, the row's own
 * until given (the row follows the entitlement when a batch reserves or settles).
 */
export function historyAllowance(
  u: string,
  quota: r<RawBuilder<number>> = sql.ref<number>(`${u}.quota`),
) {
  return sql<number>`(CASE WHEN ${sql.ref(`${u}.history_continued`)} = 1 THEN ${quota}
    ELSE ${quota} * ${sql.lit(HISTORY_QUOTA_SHARE_PERCENT)} / 100 END)`;
}

/**
 * What history may still take from the quota: its allowance less what it spent after the gift and what its runs
 * hold (may be negative).
 */
function historyQuotaLeft(row: r<Row>) {
  return sql<number>`coalesce((SELECT ${historyAllowance("u")} - (u.history_messages - u.gift_used)
      - (SELECT coalesce(sum(held.quota_messages), 0) FROM usage_reservations AS held
        WHERE held.group_id = u.group_id AND held.period_start = u.period_start AND held.kind = 'run')
    FROM space_usage AS u WHERE u.group_id = ${row.group} AND u.period_start = ${row.start}), 0)`;
}

/** What new work can take from the quota: what is left of it, and for history no more than its allowance. */
function quotaRoom(row: r<Row>, history: boolean) {
  return history
    ? sql<number>`max(min(${quotaLeft(row)}, ${historyQuotaLeft(row)}), 0)`
    : sql<number>`max(${quotaLeft(row)}, 0)`;
}

/** What new work can reserve: the quota room, and for history the gift too. */
function room(row: r<Row>, history: boolean) {
  const quota = quotaRoom(row, history);
  return history
    ? sql<number>`(${quota} + max(${giftLeft(row.group)}, 0))`
    : quota;
}

/**
 * The state the members' feeds are told, as a number: 2 for work that spends the quota (live windows), 1 for work
 * that history can still take (the gift, or the quota within its allowance), 0 for none: 3, 2 (history paused
 * itself, or runs hold its whole allowance), 1 (only the gift) or 0.
 */
function stateOf(row: r<Row>) {
  return sql<number>`(CASE WHEN ${quotaLeft(row)} > 0 THEN 2 ELSE 0 END
    + CASE WHEN ${room(row, true)} > 0 THEN 1 ELSE 0 END)`;
}

/**
 * The Space's period row, made or brought up to date from its entitlement (an upgrade raises the quota; a renewal
 * starts a new row). Idempotent, and it writes only when something changed. Run it first in a batch that reserves,
 * with `when` the batch's own conditions so a refused request writes nothing.
 */
export function ensureUsage(
  group: SpaceRef,
  month: r<UsagePeriod>,
  now: number,
  when: r<RawBuilder<boolean>>,
) {
  return sql`INSERT INTO space_usage (group_id, period_start, period_end, quota, updated_at)
    SELECT e.group_id, coalesce(e.period_start, ${month.start}), coalesce(e.period_end, ${month.end}),
      e.monthly_messages, ${now}
    FROM entitlements AS e WHERE e.group_id = ${groupOf(group)} AND ${when}
    ON CONFLICT (group_id, period_start) DO UPDATE
      SET quota = excluded.quota, period_end = excluded.period_end, updated_at = excluded.updated_at
      WHERE space_usage.quota <> excluded.quota OR space_usage.period_end <> excluded.period_end`;
}

/** The Space has something new work of this kind can reserve: the condition of the insert that starts the work. */
export function hasRoom(
  group: SpaceRef,
  month: r<UsagePeriod>,
  history: boolean,
) {
  return sql<boolean>`${room(periodOf(group, month), history)} > 0`;
}

/**
 * One row with `room` (what could be reserved) and `ends_at` (when the period ends), read before the insert, for
 * the refusal's retry time when nothing was enqueued. For a history run, `quota_left` and `gift_left` (what the
 * Space has at all, held reservations aside) tell exhaustion from a pause, and `paused` is the member's own pause.
 */
export function readRoom(
  group: SpaceRef,
  month: r<UsagePeriod>,
  history: boolean,
) {
  const row = periodOf(group, month);
  return sql`SELECT ${room(row, history)} AS room,
    (SELECT u.period_end FROM space_usage AS u
      WHERE u.group_id = ${row.group} AND u.period_start = ${row.start}) AS ends_at`;
}

/** `readRoom` for a history run started by `tenant`: with what tells exhaustion from a pause, and the member's own. */
export function readHistoryRoom(
  group: SpaceRef,
  month: r<UsagePeriod>,
  tenant: string,
) {
  const row = periodOf(group, month);
  return sql`SELECT ${room(row, true)} AS room,
    (SELECT u.period_end FROM space_usage AS u
      WHERE u.group_id = ${row.group} AND u.period_start = ${row.start}) AS ends_at,
    max(${quotaLeft(row)}, 0) AS quota_left, max(${giftLeft(row.group)}, 0) AS gift_left,
    EXISTS (SELECT 1 FROM group_members AS m WHERE m.group_id = ${row.group} AND m.tenant_id = ${tenant}
      AND m.history_paused_at IS NOT NULL) AS paused`;
}

/** A `readRoom` row: when the period ends if the Space had no room, else null. */
export function exhaustedUntil(row: r<Record<string, unknown>> | undefined) {
  // libSQL batch erases result types; `readRoom` returns these two integer columns.
  return row !== undefined && Number(row.room) <= 0 && row.ends_at !== null
    ? Number(row.ends_at)
    : null;
}

/**
 * Tells each member's feed (`group_usage`) when the Space's usage state differs from the one it last told, and
 * records the new one. Both transitions are told: running out, and work becoming possible again. A state that did
 * not change selects no recipient, so the statements write nothing.
 */
function edge(row: r<Row>, now: number) {
  const state = stateOf(row);
  const drifted = sql<boolean>`EXISTS (SELECT 1 FROM space_usage AS u
    WHERE u.group_id = ${row.group} AND u.period_start = ${row.start} AND u.notified_state <> ${state})`;
  return [
    ...changeStatements({
      kind: "group_usage",
      recipients: sql`SELECT member.tenant_id AS user_id, member.group_id AS subject_id
        FROM group_members AS member WHERE member.group_id = ${row.group} AND ${drifted}`,
      when: sql<boolean>`1`,
      now,
    }),
    sql`UPDATE space_usage SET notified_state = ${state}, updated_at = ${now}
      WHERE group_id = ${row.group} AND period_start = ${row.start} AND notified_state <> ${state}`,
  ];
}

/** The edge check for the Space's current period, after something changed what history may take (a continue). */
export function currentUsageEdge(
  group: string,
  month: r<UsagePeriod>,
  now: number,
) {
  return edge(periodOf(group, month), now);
}

/** The edge check for a period that is known by its start, after a sweep released reservations in it. */
export function usageEdge(group: string, start: number, now: number) {
  return edge({ group: groupOf(group), start: sql<number>`${start}` }, now);
}

type Reserve = {
  /** The job's id, or the history run's id. */
  owner: string;
  kind: "job" | "run";
  group: SpaceRef;
  month: r<UsagePeriod>;
  /** History drinks the gift first, then the quota; everything else spends the quota. */
  history: boolean;
  messages: number;
  now: number;
};

/**
 * The statements that reserve a job's or run's messages, for the batch that inserts it, after the insert. They
 * reserve only when the owner was inserted by this batch and holds nothing yet, so a duplicate request or a
 * retried batch reserves nothing more. The reservation is what is left of the gift (history) and then the quota,
 * up to `messages`: work never waits for a whole run to fit, and the next request finds the room spent.
 */
export function reserve(input: r<Reserve>) {
  const row = periodOf(input.group, input.month);
  const inserted =
    input.kind === "job"
      ? sql<boolean>`EXISTS (SELECT 1 FROM jobs WHERE id = ${input.owner})`
      : sql<boolean>`EXISTS (SELECT 1 FROM history_runs WHERE id = ${input.owner})`;
  const gift = input.history
    ? sql<number>`min(${input.messages}, max(${giftLeft(row.group)}, 0))`
    : sql<number>`0`;
  return [
    sql`WITH gift (messages) AS (SELECT ${gift}),
        take (gift, quota) AS (SELECT gift.messages,
          min(${input.messages} - gift.messages, ${quotaRoom(row, input.history)}) FROM gift)
      INSERT INTO usage_reservations (owner_id, kind, group_id, period_start, gift_messages, quota_messages, created_at)
      SELECT ${input.owner}, ${input.kind}, ${row.group}, ${row.start}, take.gift, take.quota, ${input.now}
      FROM take WHERE ${inserted} AND take.gift + take.quota > 0
        AND NOT EXISTS (SELECT 1 FROM usage_reservations WHERE owner_id = ${input.owner})`,
    ...edge(row, input.now),
  ];
}

type Settle = {
  /** The reservation's owner: the job's id, or its history run's id. */
  owner: string;
  jobId: string;
  /** The committed window: its digest, with the index for a history window. */
  windowKey: string;
  group: string;
  history: boolean;
  /** The window's message count, which is what its enqueue reserved. */
  messages: number;
  month: r<UsagePeriod>;
  now: number;
};

/**
 * The statements that settle one committed window, for the commit's control batch. The messages count in the
 * period the reservation was made in (the current period when there is none), the gift part first for history,
 * and the reservation shrinks by what it covered; a window past its reservation still counts in full, since
 * committed work is never refused. The window's usage record goes in the same batch, and every counter statement
 * runs only while that record is absent, so a replayed commit, from this attempt or the next, counts once.
 */
export function settle(input: r<Settle>) {
  const { owner, jobId, windowKey, messages } = input;
  const held = (column: "gift_messages" | "quota_messages") =>
    sql<number>`coalesce((SELECT ${sql.ref(column)} FROM usage_reservations WHERE owner_id = ${owner}), 0)`;
  const current = periodOf(input.group, input.month);
  const start = sql<number | null>`coalesce(
    (SELECT period_start FROM usage_reservations WHERE owner_id = ${owner}), ${current.start})`;
  const fresh = sql<boolean>`NOT EXISTS (SELECT 1 FROM usage_commits
    WHERE job_id = ${jobId} AND window_key = ${windowKey})`;
  const gift = input.history
    ? sql<number>`min(${messages}, ${held("gift_messages")})`
    : sql<number>`0`;
  const quota = sql<number>`min(${messages} - ${gift}, ${held("quota_messages")})`;
  const counter = sql.ref(input.history ? "history_messages" : "live_messages");
  const recorded = sql<number | null>`(SELECT period_start FROM usage_commits
    WHERE job_id = ${jobId} AND window_key = ${windowKey})`;
  return [
    ensureUsage(input.group, input.month, input.now, sql<boolean>`1`),
    sql`UPDATE space_usage SET ${counter} = ${counter} + ${messages},
        gift_used = gift_used + ${gift}, updated_at = ${input.now}
      WHERE group_id = ${input.group} AND period_start = ${start} AND ${fresh}`,
    sql`UPDATE space_gifts SET used = used + ${gift}
      WHERE group_id = ${input.group} AND ${fresh} AND ${gift} > 0`,
    sql`UPDATE usage_reservations SET gift_messages = gift_messages - ${gift},
        quota_messages = quota_messages - ${quota}
      WHERE owner_id = ${owner} AND ${fresh}`,
    // After the reservation's counters: the record names the period the reservation was in.
    sql`INSERT INTO usage_commits (job_id, window_key, group_id, period_start, history, messages, created_at)
      SELECT ${jobId}, ${windowKey}, ${input.group}, ${start}, ${input.history ? 1 : 0}, ${messages}, ${input.now}
      WHERE ${fresh} AND EXISTS (SELECT 1 FROM space_usage
        WHERE group_id = ${input.group} AND period_start = ${start})
      ON CONFLICT (job_id, window_key) DO NOTHING`,
    // A job's reservation is spent with its window; a run's lasts until the run ends (the sweep).
    sql`DELETE FROM usage_reservations WHERE owner_id = ${owner} AND kind = 'job'
      AND gift_messages = 0 AND quota_messages = 0`,
    ...edge({ group: groupOf(input.group), start: recorded }, input.now),
  ];
}

/**
 * Credits a new Space's import gift (C134): `IMPORT_GIFT_PER_SEAT` for each seat of its first entitlement, once.
 * For the batch that makes the entitlement, after it; a repeat does nothing, and neither does a renewal, an
 * upgrade or a repurchase for the same Space.
 */
export function creditGift(groupId: string, now: number) {
  return sql`INSERT INTO space_gifts (group_id, total, credited_at)
    SELECT e.group_id, e.seats * ${IMPORT_GIFT_PER_SEAT}, ${now}
    FROM entitlements AS e WHERE e.group_id = ${groupId}
    ON CONFLICT (group_id) DO NOTHING`;
}
