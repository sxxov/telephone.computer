import type { ControlSchema } from "@server/common/control-db/schema";
import { sql, type Kysely } from "kysely";

const TERMS = [
  "plan",
  "seats",
  "monthly_messages",
  "period_start",
  "period_end",
  "source",
] as const;

/** Puts a migrated control database back as migration 0028 left it: the subscriptions lose their pending plan. */
async function rewindPendingPlan(db: Kysely<ControlSchema>): Promise<void> {
  await sql`ALTER TABLE store_subscriptions DROP COLUMN pending_plan`.execute(
    db,
  );
  await sql`DELETE FROM control_migrations WHERE name = '0029-pending-plan'`.execute(
    db,
  );
}

/**
 * Puts a migrated control database back as migration 0027 left it (after 0029, see above): the members' pause column goes, and the
 * usage table keeps the wider state check and the continue column 0028 gave it, which the next run of 0028 (or
 * the drop of the table, one step further back) leaves no trace of.
 */
async function rewindHistoryPause(db: Kysely<ControlSchema>): Promise<void> {
  await rewindPendingPlan(db);
  await sql`ALTER TABLE group_members DROP COLUMN history_paused_at`.execute(
    db,
  );
  await sql`DELETE FROM control_migrations WHERE name = '0028-history-pause'`.execute(
    db,
  );
}

/**
 * Puts a migrated control database back as migration 0026 left it (after 0028, see above): the change entries of finished clears go
 * and the table is rebuilt with the kind check it had, so a test can run 0027 again or rewind further.
 */
export async function rewindChangeFeedMemories(
  db: Kysely<ControlSchema>,
): Promise<void> {
  await rewindHistoryPause(db);
  await sql`DELETE FROM change_entries WHERE kind IN ('chat_memories', 'group_memories')`.execute(
    db,
  );
  await sql`ALTER TABLE change_entries RENAME TO change_entries_new`.execute(
    db,
  );
  await sql`CREATE TABLE change_entries (
    user_id TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('group_chats', 'group_entitlement', 'group_usage', 'group_members', 'device_revoked')),
    subject_id TEXT NOT NULL CHECK (length(subject_id) BETWEEN 1 AND 256),
    seq INTEGER NOT NULL CHECK (seq > 0),
    created_at INTEGER NOT NULL
  )`.execute(db);
  await sql`INSERT INTO change_entries (user_id, kind, subject_id, seq, created_at)
    SELECT user_id, kind, subject_id, seq, created_at FROM change_entries_new ORDER BY rowid`.execute(
    db,
  );
  await sql`DROP TABLE change_entries_new`.execute(db);
  await sql`CREATE UNIQUE INDEX change_entries_key ON change_entries (user_id, kind, subject_id)`.execute(
    db,
  );
  await sql`CREATE UNIQUE INDEX change_entries_position ON change_entries (user_id, seq)`.execute(
    db,
  );
  await sql`CREATE INDEX change_entries_age ON change_entries (created_at)`.execute(
    db,
  );
  await sql`DELETE FROM control_migrations WHERE name = '0027-change-feed-memories'`.execute(
    db,
  );
}

/**
 * Puts a migrated control database back as migration 0024 left it, by undoing 0027 (see above), 0026 (the message
 * usage tables; the change feed's wider CHECK stays, which the next run of 0026 rebuilds the same) and 0025 (the
 * plan terms of grants, entitlements and store subscriptions), so a test can rewind further or run them again.
 */
export async function rewindPlanTerms(
  db: Kysely<ControlSchema>,
): Promise<void> {
  await rewindChangeFeedMemories(db);
  for (const table of [
    "space_usage",
    "space_gifts",
    "usage_reservations",
    "usage_commits",
  ])
    await sql`DROP TABLE ${sql.table(table)}`.execute(db);
  await sql`DELETE FROM control_migrations WHERE name = '0026-space-usage'`.execute(
    db,
  );
  for (const table of ["pilot_grants", "entitlements"])
    for (const column of TERMS)
      await sql`ALTER TABLE ${sql.table(table)} DROP COLUMN ${sql.ref(column)}`.execute(
        db,
      );
  for (const column of [
    "plan",
    "slot",
    "seats",
    "monthly_messages",
    "period_start",
    "period_end",
  ])
    await sql`ALTER TABLE store_subscriptions DROP COLUMN ${sql.ref(column)}`.execute(
      db,
    );
  await sql`DELETE FROM control_migrations WHERE name = '0025-plan-terms'`.execute(
    db,
  );
}
