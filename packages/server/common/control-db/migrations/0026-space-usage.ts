import { sql, type Kysely, type Migration } from "kysely";

// Message usage per Space (BP-03, C134): the monthly counter, the one-time import gift, what running jobs have
// reserved, and a record of each committed window, so a replayed commit counts once. Reserved messages are not a
// counter: the sum of the Space's reservation rows is, so a released or settled reservation cannot leave a stale
// total behind.
export const spaceUsageMigration: Migration = {
  async up(db: Kysely<Record<string, unknown>>): Promise<void> {
    // One row per Space and billing period, made at the Space's first use in it. `quota` follows the entitlement
    // (an upgrade raises it). `notified_state` is the usage state the members' change feeds were last told:
    // 3 everything open, 1 only history open (the gift), 0 everything closed.
    await sql`CREATE TABLE space_usage (
      group_id TEXT NOT NULL,
      period_start INTEGER NOT NULL,
      period_end INTEGER NOT NULL,
      quota INTEGER NOT NULL CHECK (quota >= 0),
      live_messages INTEGER NOT NULL DEFAULT 0 CHECK (live_messages >= 0),
      history_messages INTEGER NOT NULL DEFAULT 0 CHECK (history_messages >= 0),
      gift_used INTEGER NOT NULL DEFAULT 0 CHECK (gift_used >= 0),
      notified_state INTEGER NOT NULL DEFAULT 3 CHECK (notified_state IN (0, 1, 3)),
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (group_id, period_start)
    )`.execute(db);
    // The Space's import gift, credited once with its first entitlement (a Space made before this migration has none).
    await sql`CREATE TABLE space_gifts (
      group_id TEXT NOT NULL PRIMARY KEY,
      total INTEGER NOT NULL CHECK (total >= 0),
      used INTEGER NOT NULL DEFAULT 0 CHECK (used >= 0),
      credited_at INTEGER NOT NULL
    )`.execute(db);
    // What a job (or a history run) has reserved and not yet settled, split into the gift and the quota, against
    // the period it was reserved in. The owner is a job id, or a history run id for the whole run.
    await sql`CREATE TABLE usage_reservations (
      owner_id TEXT NOT NULL PRIMARY KEY,
      kind TEXT NOT NULL CHECK (kind IN ('job', 'run')),
      group_id TEXT NOT NULL,
      period_start INTEGER NOT NULL,
      gift_messages INTEGER NOT NULL DEFAULT 0 CHECK (gift_messages >= 0),
      quota_messages INTEGER NOT NULL DEFAULT 0 CHECK (quota_messages >= 0),
      created_at INTEGER NOT NULL
    )`.execute(db);
    await sql`CREATE INDEX usage_reservations_space
      ON usage_reservations (group_id, period_start)`.execute(db);
    // One row per window a job committed: content-free, keyed so a replay of the same window finds it.
    await sql`CREATE TABLE usage_commits (
      job_id TEXT NOT NULL,
      window_key TEXT NOT NULL,
      group_id TEXT NOT NULL,
      period_start INTEGER NOT NULL,
      history INTEGER NOT NULL CHECK (history IN (0, 1)),
      messages INTEGER NOT NULL CHECK (messages >= 0),
      created_at INTEGER NOT NULL,
      PRIMARY KEY (job_id, window_key)
    )`.execute(db);
    await sql`CREATE INDEX usage_commits_age ON usage_commits (created_at)`.execute(
      db,
    );
    // The change feed learns `group_usage`. A CHECK cannot be widened in place, so the table is rebuilt with the
    // same rows and indexes (no other table refers to it).
    await sql`CREATE TABLE change_entries_next (
      user_id TEXT NOT NULL,
      kind TEXT NOT NULL CHECK (kind IN ('group_chats', 'group_entitlement', 'group_usage', 'group_members', 'device_revoked')),
      subject_id TEXT NOT NULL CHECK (length(subject_id) BETWEEN 1 AND 256),
      seq INTEGER NOT NULL CHECK (seq > 0),
      created_at INTEGER NOT NULL
    )`.execute(db);
    await sql`INSERT INTO change_entries_next (user_id, kind, subject_id, seq, created_at)
      SELECT user_id, kind, subject_id, seq, created_at FROM change_entries`.execute(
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
    await sql`CREATE INDEX change_entries_age ON change_entries (created_at)`.execute(
      db,
    );
  },
};
