import type { ControlDb } from "@server/common/control-db/client";
import { migrateControlDb } from "@server/common/control-db/migrate";
import { AppError } from "@server/common/platform/errors";
import assert from "node:assert/strict";
import { sql } from "kysely";
import { describeError } from "./report";

export async function migrationRollback(control: ControlDb) {
  await control.run(sql`CREATE TABLE groups (id TEXT PRIMARY KEY)`);
  await control.run(sql`INSERT INTO groups (id) VALUES ('preexisting')`);
  let failure: unknown;
  try {
    await migrateControlDb(control.db);
  } catch (error) {
    failure = error;
  }
  assert(failure instanceof AppError);
  assert.equal(failure.code, "control_db_migration_failed");
  const error = describeError(failure);
  if (
    !error.chain.some(
      (cause) =>
        (cause.code === "SQLITE_ERROR" &&
          /groups.*already exists/i.test(cause.message)) ||
        (cause.code === "GenericFailure" &&
          cause.message ===
            "prepare failed: Parse error: table groups already exists"),
    )
  )
    throw new Error("Expected native groups table-already-exists rejection", {
      cause: failure,
    });
  const remaining = await sql<{ name: string }>`SELECT name FROM sqlite_schema
    WHERE type = 'table' AND name NOT IN (
      'control_migrations', 'control_migrations_lock', '__turso_internal_mvcc_meta'
    ) ORDER BY name`.execute(control.db);
  assert.deepEqual(remaining.rows, [{ name: "groups" }]);
  const preserved = await sql<{ id: string }>`SELECT id FROM groups`.execute(
    control.db,
  );
  assert.deepEqual(preserved.rows, [{ id: "preexisting" }]);
  const receipts = await sql`SELECT name FROM control_migrations`.execute(
    control.db,
  );
  assert.deepEqual(receipts.rows, []);
  return {
    error,
    remainingTableCount: remaining.rows.length,
    preservedRowCount: preserved.rows.length,
    migrationReceiptCount: receipts.rows.length,
  };
}
