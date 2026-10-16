import { migrateControlDb } from "@server/common/control-db/migrate";
import { expect, test } from "bun:test";
import { sql } from "kysely";
import { makeControlDb } from "../../../support/control-db-fixture";

// Migration 0017 rebuilds the jobs table to add the `clear_chat_memories` kind (P3-17).

test("the rebuilt jobs table takes the new kind, drops the mail kind, and keeps its indexes and unique keys", async () => {
  const fixture = await makeControlDb();
  try {
    const { db } = fixture.control;
    await migrateControlDb(db);
    const indexes = await sql<{ name: string }>`SELECT name FROM sqlite_schema
      WHERE type = 'index' AND tbl_name = 'jobs' AND name NOT LIKE 'sqlite_%'
      ORDER BY name`.execute(db);
    expect(indexes.rows.map((row) => row.name)).toEqual([
      "jobs_history_run",
      "jobs_idempotency_unique",
      "jobs_leased_chat_unique",
      "jobs_leased_expiry",
      "jobs_queued_apply_outbox_unique",
      "jobs_queued_priority",
      "jobs_tenant",
      "jobs_tenant_migration_lease",
    ]);
    const insert = (id: string, kind: string, key = `key-${id}`) =>
      sql`INSERT INTO jobs (id, kind, tenant_id, chat_key, idempotency_key, priority, max_attempts,
          run_after, payload, created_at, updated_at)
        VALUES (${id}, ${kind}, 'tenant-1', ${"c".repeat(64)}, ${key}, 0, 5, 0, '{}', 30, 30)`.execute(
        db,
      );
    await insert("clear", "clear_chat_memories");
    await insert("kept", "apply_outbox");
    await expect(insert("mail", "send_email")).rejects.toThrow();
    await expect(insert("other", "unknown_kind")).rejects.toThrow();
    // An idempotency key is unique among live jobs, as before the rebuild.
    await expect(insert("again", "apply_outbox", "key-kept")).rejects.toThrow();
    // The tenant's queued apply_outbox is unique too, and a clear is not one.
    await expect(insert("second", "apply_outbox")).rejects.toThrow();
    await insert("another-clear", "clear_chat_memories");
  } finally {
    await fixture.cleanup();
  }
});
