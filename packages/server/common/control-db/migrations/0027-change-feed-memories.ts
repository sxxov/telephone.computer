import { sql, type Kysely, type Migration } from "kysely";

export const changeFeedMemoriesMigration: Migration = {
  async up(db: Kysely<Record<string, unknown>>): Promise<void> {
    // A finished clear of a chat's memories (P3-23) writes `chat_memories` and `group_memories` entries, which
    // the kind CHECK of `change_entries` does not allow and SQLite cannot widen in place: the table is rebuilt
    // with the same columns, rows and indexes, so positions and keys stay as they were.
    await sql`CREATE TABLE change_entries_next (
      user_id TEXT NOT NULL,
      kind TEXT NOT NULL CHECK (kind IN (
        'group_chats', 'group_entitlement', 'group_usage', 'group_members', 'device_revoked',
        'chat_memories', 'group_memories'
      )),
      subject_id TEXT NOT NULL CHECK (length(subject_id) BETWEEN 1 AND 256),
      seq INTEGER NOT NULL CHECK (seq > 0),
      created_at INTEGER NOT NULL
    )`.execute(db);
    await sql`INSERT INTO change_entries_next (user_id, kind, subject_id, seq, created_at)
      SELECT user_id, kind, subject_id, seq, created_at FROM change_entries ORDER BY rowid`.execute(
      db,
    );
    await sql`DROP TABLE change_entries`.execute(db);
    await sql`ALTER TABLE change_entries_next RENAME TO change_entries`.execute(
      db,
    );
    await sql`CREATE UNIQUE INDEX change_entries_key
      ON change_entries (user_id, kind, subject_id)`.execute(db);
    await sql`CREATE UNIQUE INDEX change_entries_position
      ON change_entries (user_id, seq)`.execute(db);
    await sql`CREATE INDEX change_entries_age
      ON change_entries (created_at)`.execute(db);
  },
};
