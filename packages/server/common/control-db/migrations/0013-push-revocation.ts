import { sql, type Kysely, type Migration } from "kysely";

export const pushRevocationMigration: Migration = {
  async up(db: Kysely<Record<string, unknown>>): Promise<void> {
    // When the notification relay confirmed it revoked a revoked device's push registrations (M4b).
    await sql`ALTER TABLE devices ADD COLUMN push_revoked_at INTEGER
      CHECK (push_revoked_at IS NULL OR revoked_at IS NOT NULL)`.execute(db);
    // The API's sweep takes the oldest revoked devices the relay has not confirmed yet.
    await sql`CREATE INDEX devices_push_revocation ON devices (revoked_at, id)
      WHERE revoked_at IS NOT NULL AND push_revoked_at IS NULL`.execute(db);
  },
};
