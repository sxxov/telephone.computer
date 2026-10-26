import { sql, type CompiledQuery } from "kysely";
import type { ControlDb } from "../client";

/**
 * Records that OpenAI refused a call for its spend limit at `refusedAt`. The row only moves forward, so replicas
 * and workers reporting at once leave the latest refusal. Returned compiled, to join the batch of the job that
 * met the refusal.
 */
export function recordSpendLimit(
  control: ControlDb,
  refusedAt: number,
): CompiledQuery {
  return control.db
    .insertInto("llm_spend_limit")
    .values({ id: 1, refused_at: refusedAt })
    .onConflict((conflict) =>
      conflict.column("id").doUpdateSet({
        refused_at: sql<number>`max(llm_spend_limit.refused_at, excluded.refused_at)`,
      }),
    )
    .compile();
}

/** When OpenAI last refused for its spend limit, or undefined if it never has. */
export async function readSpendLimit(
  control: ControlDb,
): Promise<number | undefined> {
  const row = await control.db
    .selectFrom("llm_spend_limit")
    .select("refused_at")
    .where("id", "=", 1)
    .executeTakeFirst();
  return row?.refused_at;
}
