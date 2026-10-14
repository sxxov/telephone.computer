import { sql, type Kysely, type Migration } from "kysely";

export const groupDeletionMigration: Migration = {
  async up(db: Kysely<Record<string, unknown>>): Promise<void> {
    // When the owner deleted the group (P3-14). From then on no read treats it as a group; the row
    // stays, content-free apart from its name, so its consumed grant and access epoch stay recorded.
    await sql`ALTER TABLE groups ADD COLUMN deleted_at INTEGER`.execute(db);
    // When disposal removed the deleted group's last membership, assignment, invitation and cache row.
    await sql`ALTER TABLE groups ADD COLUMN disposed_at INTEGER
      CHECK (disposed_at IS NULL OR deleted_at IS NOT NULL)`.execute(db);
    // Disposal takes the oldest deleted group it has not finished.
    await sql`CREATE INDEX groups_disposal ON groups (deleted_at, id)
      WHERE deleted_at IS NOT NULL AND disposed_at IS NULL`.execute(db);
    // Disposal removes a deleted group's invitations a batch at a time.
    await sql`CREATE INDEX group_invitations_group
      ON group_invitations (group_id)`.execute(db);
    // Revoking a device removes the stream tickets it has not used.
    await sql`CREATE INDEX stream_tickets_device
      ON stream_tickets (device_id)`.execute(db);
  },
};
