import { sql, type Kysely, type Migration } from "kysely";

export const groupOperationsMigration: Migration = {
  async up(db: Kysely<Record<string, unknown>>): Promise<void> {
    await sql`CREATE TABLE group_creation_operations (
      actor_tenant_id TEXT NOT NULL,
      operation_id TEXT NOT NULL,
      name TEXT NOT NULL,
      group_id TEXT NOT NULL UNIQUE REFERENCES groups (id) ON DELETE CASCADE,
      PRIMARY KEY (actor_tenant_id, operation_id)
    )`.execute(db);
    await sql`CREATE TABLE group_invitations (
      id TEXT NOT NULL PRIMARY KEY,
      group_id TEXT NOT NULL REFERENCES groups (id) ON DELETE CASCADE,
      invited_by TEXT NOT NULL,
      email TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('admin', 'member')),
      token_hash TEXT NOT NULL UNIQUE CHECK (length(token_hash) = 64),
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL CHECK (expires_at > created_at),
      consumed_by TEXT,
      consumed_at INTEGER,
      revoked_at INTEGER,
      CHECK ((consumed_by IS NULL) = (consumed_at IS NULL))
    )`.execute(db);
    await sql`CREATE UNIQUE INDEX group_members_owner_unique
      ON group_members (group_id) WHERE role = 'owner'`.execute(db);
  },
};
