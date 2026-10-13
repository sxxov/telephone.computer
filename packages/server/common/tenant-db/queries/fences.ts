import type { Client } from "@libsql/client";
import type { TenantStatement } from "./statements";

// The commit guard's trigger raises this when the expected generation is not the chat's fence.
const FENCE_LOST = /\btenant_write_fence_lost\b/;
const CONSTRAINT_CODES: ReadonlySet<unknown> = new Set([
  "SQLITE_CONSTRAINT",
  "SQLITE_CONSTRAINT_TRIGGER",
]);

/**
 * Bumps the chat's write fence and returns the new generation. A fencing job's
 * claim calls it after leasing the job, so any older claimant's commit fails.
 */
export async function bumpFence(
  client: Client,
  chatKey: string,
): Promise<number> {
  const result = await client.execute({
    sql: `INSERT INTO write_fences (chat_key, generation) VALUES (?, 1)
      ON CONFLICT (chat_key) DO UPDATE SET generation = generation + 1
      RETURNING generation`,
    args: [chatKey],
  });
  const generation = result.rows[0]?.generation;
  if (typeof generation !== "number")
    throw new TypeError("Fence generation must be an INTEGER");
  return generation;
}

/** A commit batch's first statement: aborts the batch unless `generation` is the chat's fence. */
export function guardCommit(
  chatKey: string,
  generation: number,
): TenantStatement {
  return {
    sql: "INSERT INTO commit_guard (chat_key, expected_generation) VALUES (?, ?)",
    args: [chatKey, generation],
  };
}

/** A commit batch's last statement. */
export function releaseCommitGuard(chatKey: string): TenantStatement {
  return {
    sql: "DELETE FROM commit_guard WHERE chat_key = ?",
    args: [chatKey],
  };
}

/**
 * Whether a batch failed on the commit guard: SQLITE_CONSTRAINT_TRIGGER
 * locally, or SQLITE_CONSTRAINT over Hrana, with the guard's RAISE message.
 */
export function isStaleFence(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  if (
    "code" in error &&
    CONSTRAINT_CODES.has(error.code) &&
    "message" in error &&
    typeof error.message === "string" &&
    FENCE_LOST.test(error.message)
  )
    return true;
  return "cause" in error && error.cause !== error && isStaleFence(error.cause);
}
