import { sql, type CompiledQuery } from "kysely";
import type { ControlDb } from "../client";

export type UsageTotal = {
  task: string;
  model: string;
  usageKnown: boolean;
  inputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  cachedTokens: number;
  costMicros: number;
  reservedCostMicros: number;
};

/** Takes the larger of the stored and the incoming running total. */
const larger = (column: string) =>
  sql<number>`max(${sql.ref(`usage_ledger.${column}`)}, ${sql.ref(`excluded.${column}`)})`;

/**
 * Records one attempt's usage, keyed by (job, attempt, task). Each commit of
 * an attempt carries the attempt's running totals, so a history job's later
 * windows raise the row and a replayed commit leaves it as it was.
 */
export function recordUsage(
  control: ControlDb,
  scope: r<{
    jobId: string;
    groupId: string | null;
    tenantId: string | null;
    attempt: number;
    now: number;
  }>,
  totals: readonly r<UsageTotal>[],
): CompiledQuery[] {
  if (totals.length === 0) return [];
  return [
    control.db
      .insertInto("usage_ledger")
      .values(
        totals.map((total) => ({
          job_id: scope.jobId,
          group_id: scope.groupId,
          tenant_id: scope.tenantId,
          task: total.task,
          model: total.model,
          input_tokens: total.inputTokens,
          output_tokens: total.outputTokens,
          reasoning_tokens: total.reasoningTokens,
          cached_tokens: total.cachedTokens,
          cost_micros: total.costMicros,
          usage_known: total.usageKnown ? 1 : 0,
          reserved_cost_micros: total.reservedCostMicros,
          attempt: scope.attempt,
          created_at: scope.now,
        })),
      )
      .onConflict((conflict) =>
        conflict.columns(["job_id", "attempt", "task"]).doUpdateSet({
          input_tokens: larger("input_tokens"),
          output_tokens: larger("output_tokens"),
          reasoning_tokens: larger("reasoning_tokens"),
          cached_tokens: larger("cached_tokens"),
          cost_micros: larger("cost_micros"),
          reserved_cost_micros: larger("reserved_cost_micros"),
          // Once a call of the attempt had unknown usage, the row stays unknown.
          usage_known: sql<
            0 | 1
          >`min(usage_ledger.usage_known, excluded.usage_known)`,
        }),
      )
      .compile(),
  ];
}

/**
 * The cost the ledger holds for rows first written in `[from, until)`, in
 * micro-dollars: every row's cost, plus the reserved cost of a row whose usage
 * is unknown, because that call may have been billed (the history status and
 * the owner-run spend guard count it the same way). A row belongs to the
 * month of its first commit, even when a later commit of the same attempt
 * raises it.
 */
export async function spentMicros(
  control: ControlDb,
  period: r<{ from: number; until: number }>,
): Promise<number> {
  const row = await control.db
    .selectFrom("usage_ledger")
    .select(
      sql<number>`COALESCE(SUM(COALESCE(cost_micros, 0)
        + CASE WHEN usage_known = 0 THEN reserved_cost_micros ELSE 0 END), 0)`.as(
        "micros",
      ),
    )
    .where("created_at", ">=", period.from)
    .where("created_at", "<", period.until)
    .executeTakeFirstOrThrow();
  return Number(row.micros);
}
