import { migrateControlDb } from "@server/common/control-db/migrate";
import { expect, test } from "bun:test";
import { sql } from "kysely";
import { makeControlDb } from "../../../support/control-db-fixture";
import { rewindLlmSpendLimit } from "../../../support/control-db-rewind";

// Migration 0030 rebuilds the jobs table for the `send_invite_email` kind (C137): it must keep every job, queued,
// leased and finished, with every column, and the same indexes.

test("0030 keeps every job and column, leased and queued ones included, and the same indexes", async () => {
  const fixture = await makeControlDb();
  try {
    const { db } = fixture.control;
    await migrateControlDb(db);
    // Back to before 0030: the invitations table as 0003 made it, and 0030 not yet run.
    await rewindLlmSpendLimit(db);
    await sql`DROP TABLE group_invitations`.execute(db);
    await sql`CREATE TABLE group_invitations (
      id TEXT NOT NULL PRIMARY KEY,
      group_id TEXT NOT NULL REFERENCES groups (id) ON DELETE CASCADE,
      invited_by TEXT NOT NULL, email TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('admin', 'member')),
      token_hash TEXT NOT NULL UNIQUE CHECK (length(token_hash) = 64),
      created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL CHECK (expires_at > created_at),
      consumed_by TEXT, consumed_at INTEGER, revoked_at INTEGER,
      CHECK ((consumed_by IS NULL) = (consumed_at IS NULL)))`.execute(db);
    await sql`DELETE FROM control_migrations WHERE name = '0030-email-invitations'`.execute(
      db,
    );
    const indexes = sql<{
      name: string;
      sql: string;
    }>`SELECT name, sql FROM sqlite_schema
      WHERE type = 'index' AND tbl_name = 'jobs' AND sql IS NOT NULL ORDER BY name`;
    const before = (await indexes.execute(db)).rows;
    await sql`INSERT INTO jobs (id, kind, tenant_id, chat_key, group_id, idempotency_key, state, priority,
        attempt, max_attempts, lease_owner, lease_expires_at, lease_generation, run_after, progress, payload,
        result_summary, error_code, created_at, updated_at)
      VALUES
        ('queued', 'apply_outbox', 'tenant-1', NULL, NULL, 'key-queued', 'queued', 5, 0, 5, NULL, NULL, 0,
          10, '{}', '{"tenantId":"tenant-1"}', '{}', NULL, 1, 2),
        ('leased', 'history', 'tenant-1', ${"c".repeat(64)}, 'group-1', 'key-leased', 'leased', 1, 2, 5,
          'replica-a', 999, 3, 20, '{"lastId":"w-4"}', '{"historyRunId":"run-1"}', '{}', NULL, 3, 4),
        ('done', 'provision_tenant', 'tenant-2', NULL, NULL, 'key-done', 'succeeded', 0, 1, 5, NULL, NULL, 1,
          30, '{}', '{"tenantId":"tenant-2"}', '{"processedCount":1}', NULL, 5, 6),
        ('failed', 'refine', 'tenant-3', ${"d".repeat(64)}, 'group-2', 'key-failed', 'failed_final', 2, 5, 5,
          NULL, NULL, 5, 40, '{}', '{}', '{}', 'model_refused', 7, 8)`.execute(
      db,
    );
    const jobs = sql`SELECT * FROM jobs ORDER BY id`;
    const rows = (await jobs.execute(db)).rows;
    expect(rows).toHaveLength(4);

    // 0030, and 0031 and 0032 after it.
    expect(await migrateControlDb(db)).toBe(3);

    expect((await jobs.execute(db)).rows).toEqual(rows);
    expect((await indexes.execute(db)).rows).toEqual(before);
    // The new kind is accepted, and the lease of the leased job still guards its chat.
    await sql`INSERT INTO jobs (id, kind, idempotency_key, priority, max_attempts, run_after, payload,
        created_at, updated_at)
      VALUES ('email', 'send_invite_email', 'key-email', 0, 5, 50, '{"invitationId":"i-1","sentAt":1}', 9, 9)`.execute(
      db,
    );
    await expect(
      sql`INSERT INTO jobs (id, kind, tenant_id, chat_key, idempotency_key, state, priority, max_attempts,
          run_after, created_at, updated_at)
        VALUES ('second', 'window', 'tenant-1', ${"c".repeat(64)}, 'key-second', 'leased', 1, 5, 1, 1, 1)`.execute(
        db,
      ),
    ).rejects.toThrow();
    await expect(
      sql`INSERT INTO jobs (id, kind, idempotency_key, priority, max_attempts, run_after, created_at, updated_at)
        VALUES ('bad', 'unknown_kind', 'key-bad', 0, 5, 1, 1, 1)`.execute(db),
    ).rejects.toThrow();
  } finally {
    await fixture.cleanup();
  }
});
