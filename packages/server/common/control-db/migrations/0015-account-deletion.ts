import { sql, type Kysely, type Migration } from "kysely";

export const accountDeletionMigration: Migration = {
  async up(db: Kysely<Record<string, unknown>>): Promise<void> {
    // When the user deleted their account (P3-15). The row stays as the tombstone: its id, with no name or
    // email, so nothing that still names the id can be mistaken for a live user.
    await sql`ALTER TABLE "user" ADD COLUMN deleted_at INTEGER`.execute(db);
    // When the erasure sweep removed the deleted user's last row and database.
    await sql`ALTER TABLE "user" ADD COLUMN erased_at INTEGER
      CHECK (erased_at IS NULL OR deleted_at IS NOT NULL)`.execute(db);
    // Wrong passwords the user confirmed a deletion with in the current window, and until when attempts are
    // refused once the limit was reached. Both are the user's row, so replicas and restarts share them.
    await sql`ALTER TABLE "user" ADD COLUMN deletion_failures INTEGER NOT NULL DEFAULT 0
      CHECK (deletion_failures >= 0)`.execute(db);
    await sql`ALTER TABLE "user" ADD COLUMN deletion_locked_until INTEGER`.execute(
      db,
    );
    // The sweep takes the oldest deleted user it has not finished.
    await sql`CREATE INDEX user_erasure ON "user" (deleted_at, id)
      WHERE deleted_at IS NOT NULL AND erased_at IS NULL`.execute(db);
    // Deletion removes every assignment a user made, in any group.
    await sql`CREATE INDEX group_assignments_owner
      ON group_assignments (owner_tenant_id)`.execute(db);
    // Erasure cancels and removes a tenant's jobs, and clears its name from the usage ledger.
    await sql`CREATE INDEX jobs_tenant ON jobs (tenant_id)
      WHERE tenant_id IS NOT NULL`.execute(db);
    await sql`CREATE INDEX usage_ledger_tenant ON usage_ledger (tenant_id)
      WHERE tenant_id IS NOT NULL`.execute(db);
    // Deletion removes the mail still queued or kept for the user's address.
    await sql`CREATE INDEX jobs_email_recipient
      ON jobs (json_extract(payload, '$.to')) WHERE kind = 'send_email'`.execute(
      db,
    );
  },
};
