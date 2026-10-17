import type { SpaceUsage } from "@common/contracts/http/usage";
import { HISTORY_QUOTA_SHARE_PERCENT } from "@common/contracts/limits";
import { sql } from "kysely";
import type { ControlDb } from "../client";
import { CHANGED, changeStatements } from "./changes";
import {
  calendarMonth,
  currentUsageEdge,
  ensureUsage,
  periodOf,
  type UsagePeriod,
} from "./space-usage";

/**
 * A Space's message usage as a member reads it, and the three controls on its history (BP-04, C134). History's own
 * pause sits beside the history runs' (pause, resume and cancel of one run), not over them: the usage decides it, so
 * it needs no write when the usage crosses the line, a continue or a resume is one row whatever the number of runs,
 * and a run a member paused alone stays paused when they resume the Space (history-gate.ts decides who waits).
 */

/** What a member reads: the contract's body, with the end of the period as epoch milliseconds. */
type UsageView = Omit<SpaceUsage, "kind" | "resetsAt"> & {
  resetsAt: number;
};
export type UsageResult =
  { kind: "usage"; usage: UsageView } | { kind: "not_authorized" };
export type HistoryAction = "continue" | "pause" | "resume";

type Input = {
  actor: string;
  groupId: string;
  month: r<UsagePeriod>;
};

/** One row: the member, the plan, the period's usage (null before the Space's first use in it) and the gift. */
function readStatement(input: r<Input>) {
  const start = periodOf(input.groupId, input.month).start;
  return sql`SELECT m.role, m.history_paused_at, e.monthly_messages,
      coalesce(e.period_end, ${input.month.end}) AS plan_period_end,
      u.period_end, u.live_messages, u.history_messages, u.gift_used, u.history_continued,
      g.total AS gift_total, g.used AS gift_spent
    FROM group_members AS m
    JOIN groups ON groups.id = m.group_id AND groups.deleted_at IS NULL
    JOIN entitlements AS e ON e.group_id = m.group_id
    LEFT JOIN space_usage AS u ON u.group_id = m.group_id AND u.period_start = ${start}
    LEFT JOIN space_gifts AS g ON g.group_id = m.group_id
    WHERE m.group_id = ${input.groupId} AND m.tenant_id = ${input.actor}`;
}

/** The usage a row says, or not authorized when the caller is no member of a Space with a plan. */
function viewOf(row: r<Record<string, unknown>> | undefined): UsageResult {
  if (row === undefined) return { kind: "not_authorized" };
  // libSQL batch erases result types; `readStatement` returns these columns.
  const count = (key: string) => Number(row[key] ?? 0);
  // The plan's messages are the entitlement's: the period's row follows it when work next reserves or settles.
  const quota = count("monthly_messages");
  const continued = count("history_continued") === 1;
  const quotaLeft = Math.max(
    0,
    quota -
      count("live_messages") -
      count("history_messages") +
      count("gift_used"),
  );
  const giftLeft =
    row.gift_total === null
      ? 0
      : Math.max(0, count("gift_total") - count("gift_spent"));
  const historyLimit = continued
    ? quota
    : Math.floor((quota * HISTORY_QUOTA_SHARE_PERCENT) / 100);
  const spent = count("history_messages") - count("gift_used");
  const closed = giftLeft <= 0 && (quotaLeft <= 0 || spent >= historyLimit);
  const exhausted = giftLeft <= 0 && quotaLeft <= 0;
  const paused = row.history_paused_at !== null;
  return {
    kind: "usage",
    usage: {
      resetsAt: count(
        row.period_end === null ? "plan_period_end" : "period_end",
      ),
      quota,
      quotaLeft,
      liveUsed: count("live_messages"),
      historyUsed: count("history_messages"),
      giftTotal: count("gift_total"),
      giftLeft,
      historyLimit,
      continued,
      canContinue: row.role === "owner" || row.role === "admin",
      historyState: exhausted
        ? "exhausted"
        : paused
          ? "manual_paused"
          : closed
            ? "auto_paused"
            : "running",
    },
  };
}

/** The Space's usage for one of its members; not authorized for anyone else. */
export async function readSpaceUsage(
  control: ControlDb,
  input: r<Omit<Input, "month"> & { now: number }>,
): Promise<UsageResult> {
  const month = calendarMonth(input.now);
  const result = await control.run(readStatement({ ...input, month }));
  return viewOf(result.rows[0]);
}

/** The member may change this: a continue is the owner's or an admin's, a pause or resume the member's own. */
function allowed(action: HistoryAction, input: r<Input>) {
  return action === "continue"
    ? sql<boolean>`EXISTS (SELECT 1 FROM group_members WHERE group_id = ${input.groupId}
        AND tenant_id = ${input.actor} AND role IN ('owner', 'admin'))`
    : sql<boolean>`EXISTS (SELECT 1 FROM group_members WHERE group_id = ${input.groupId}
        AND tenant_id = ${input.actor})`;
}

function changeStatementsFor(
  action: HistoryAction,
  input: r<Input & { now: number }>,
) {
  const { actor, groupId, month, now } = input;
  if (action === "continue")
    return [
      ensureUsage(groupId, month, now, allowed(action, input)),
      sql`UPDATE space_usage SET history_continued = 1, updated_at = ${now}
        WHERE group_id = ${groupId} AND period_start = ${periodOf(groupId, month).start}
          AND history_continued = 0 AND ${allowed(action, input)}`,
      // History may take more now: tell the members' feeds when the Space's usage state moved with it.
      ...currentUsageEdge(groupId, month, now),
    ];
  return [
    sql`UPDATE group_members SET history_paused_at = ${action === "pause" ? now : null}
      WHERE group_id = ${groupId} AND tenant_id = ${actor}
        AND (history_paused_at IS NULL) = ${action === "pause" ? 1 : 0}`,
    // Only the member's own devices wait on their pause, so only they are told, and only when it changed.
    ...changeStatements({
      kind: "group_usage",
      recipients: sql`SELECT ${actor} AS user_id, ${groupId} AS subject_id`,
      when: CHANGED,
      now,
    }),
  ];
}

/**
 * Continues, pauses or resumes a Space's history for a member, in one batch, and answers the Space's usage after it.
 * Each is idempotent: a repeat writes nothing and tells no feed.
 */
export function controlSpaceHistory(
  control: ControlDb,
  input: r<Omit<Input, "month"> & { action: HistoryAction; now: number }>,
  signal: AbortSignal,
): Promise<UsageResult> {
  const month = calendarMonth(input.now);
  const scope = { ...input, month };
  return control.withWriteRetry(async () => {
    const results = await control.batch([
      ...changeStatementsFor(input.action, scope),
      readStatement(scope),
    ]);
    const view = viewOf(results.at(-1)?.rows[0]);
    // A member who may not continue changed nothing: the statements above are conditioned on the role.
    return input.action === "continue" &&
      view.kind === "usage" &&
      !view.usage.canContinue
      ? { kind: "not_authorized" }
      : view;
  }, signal);
}
