import { sql } from "kysely";
import type { ControlDb } from "../client";

type DoorbellClaim = {
  now: number;
  /** A feed rung within this long waits out the rest of it. */
  minIntervalMs: number;
  limit: number;
};

/**
 * Takes up to `claim.limit` users whose change feed moved since their devices
 * were last rung (C120, M4d), oldest ring first, and marks each rung at its
 * current head, in one statement. The write is the claim: with several API
 * replicas each due feed goes to one, and a change written after it is due
 * again once the interval has passed, so a burst becomes one ring. A read
 * that finds nothing due takes no write lock.
 */
export async function claimDoorbells(
  control: ControlDb,
  claim: r<DoorbellClaim>,
  signal: AbortSignal,
): Promise<string[]> {
  signal.throwIfAborted();
  const cutoff = claim.now - claim.minIntervalMs;
  const due = sql`SELECT user_id FROM change_feeds
    WHERE head_seq > rung_seq AND (rung_at IS NULL OR rung_at <= ${cutoff})`;
  const anyDue = await sql`${due} LIMIT 1`.execute(control.db);
  if (anyDue.rows.length === 0) return [];
  const claimed = await control.withWriteRetry(
    () =>
      control.run(
        sql`UPDATE change_feeds SET rung_seq = head_seq, rung_at = ${claim.now}
          WHERE user_id IN (${due} ORDER BY rung_at, user_id LIMIT ${claim.limit})
          RETURNING user_id`,
      ),
    signal,
  );
  return claimed.rows.flatMap((row) =>
    typeof row.user_id === "string" ? [row.user_id] : [],
  );
}
