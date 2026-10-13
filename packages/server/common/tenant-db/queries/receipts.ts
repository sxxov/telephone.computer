import type { Kysely } from "kysely";
import type { TenantSchema } from "../schema";
import type { TenantStatement } from "./statements";

const RECEIPT_CONFLICT =
  /UNIQUE constraint failed: processing_receipts\.extraction_key\b/;
const CONSTRAINT_CODES: ReadonlySet<unknown> = new Set([
  "SQLITE_CONSTRAINT",
  "SQLITE_CONSTRAINT_PRIMARYKEY",
]);

/** The processing receipt for an extraction key, if its results were committed. */
export async function readReceipt(
  db: Kysely<TenantSchema>,
  extractionKey: string,
) {
  return db
    .selectFrom("processing_receipts")
    .select(["result_digest", "committed_at"])
    .where("extraction_key", "=", extractionKey)
    .executeTakeFirst();
}

/** The receipt a commit batch writes right after its guard; it makes a replay a no-op. */
export function insertReceipt(
  extractionKey: string,
  resultDigest: string,
  committedAt: number,
): TenantStatement {
  return {
    sql: `INSERT INTO processing_receipts (extraction_key, result_digest, committed_at)
      VALUES (?, ?, ?)`,
    args: [extractionKey, resultDigest, committedAt],
  };
}

/** Whether a batch failed because another commit wrote the same extraction key first. */
export function isReceiptConflict(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  if (
    "code" in error &&
    CONSTRAINT_CODES.has(error.code) &&
    "message" in error &&
    typeof error.message === "string" &&
    RECEIPT_CONFLICT.test(error.message)
  )
    return true;
  return (
    "cause" in error && error.cause !== error && isReceiptConflict(error.cause)
  );
}
