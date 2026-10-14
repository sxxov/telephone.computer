import { sql, type Kysely, type Migration } from "kysely";

export const changeFeedMigration: Migration = {
  async up(db: Kysely<Record<string, unknown>>): Promise<void> {
    // One row per user with a change feed (C120): the last position written and the last one the
    // retention sweep removed. A reader behind `swept_through` may have missed an entry.
    await sql`CREATE TABLE change_feeds (
      user_id TEXT NOT NULL PRIMARY KEY,
      head_seq INTEGER NOT NULL CHECK (head_seq >= 0),
      swept_through INTEGER NOT NULL DEFAULT 0 CHECK (swept_through >= 0 AND swept_through <= head_seq)
    )`.execute(db);
    // A user's change entries: ids only. Kind and subject are the key (`group:<id>:chats` is
    // kind `group_chats` of that group), so writing the key again replaces the older entry.
    await sql`CREATE TABLE change_entries (
      user_id TEXT NOT NULL,
      kind TEXT NOT NULL CHECK (kind IN ('group_chats', 'group_entitlement', 'group_members', 'device_revoked')),
      subject_id TEXT NOT NULL CHECK (length(subject_id) BETWEEN 1 AND 256),
      seq INTEGER NOT NULL CHECK (seq > 0),
      created_at INTEGER NOT NULL
    )`.execute(db);
    await sql`CREATE UNIQUE INDEX change_entries_key
      ON change_entries (user_id, kind, subject_id)`.execute(db);
    // A reader pages its feed in position order.
    await sql`CREATE UNIQUE INDEX change_entries_position
      ON change_entries (user_id, seq)`.execute(db);
    // The retention sweep takes the oldest entries first.
    await sql`CREATE INDEX change_entries_age
      ON change_entries (created_at)`.execute(db);
    // A chat registration finds the groups its owner selected all chats for, whose members it tells.
    await sql`CREATE INDEX group_assignments_select_all_owner
      ON group_assignments (owner_tenant_id) WHERE mode = 'select_all'`.execute(
      db,
    );
  },
};
