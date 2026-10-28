import type { SqliteConnection, SqliteDriver } from "./sqlite";

/** The file the app kept these tables in before the versioned database. */
const LEGACY_DB_FILE = "telephone-local.db";

/**
 * One schema step. `commit` runs its work in a single transaction that also
 * records the step's version, so a step is applied entirely or not at all.
 */
export type Migration = (
  db: SqliteConnection,
  driver: SqliteDriver,
  commit: (work: () => Promise<void>) => Promise<void>,
) => Promise<void>;

type AdoptedTable = { name: string; create: string; copy: string };

// Each table keeps the definition its module created in the legacy file.
const adoptedTables: readonly AdoptedTable[] = [
  {
    name: "local_chat_filters",
    create: `CREATE TABLE local_chat_filters (
      owner_id TEXT NOT NULL,
      id TEXT NOT NULL,
      name TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (owner_id, id),
      CHECK (length(name) BETWEEN 1 AND 120)
    );`,
    copy: `INSERT OR IGNORE INTO main.local_chat_filters
      (owner_id, id, name, created_at)
      SELECT owner_id, id, name, created_at FROM legacy.local_chat_filters;`,
  },
  {
    name: "local_chat_filter_members",
    create: `CREATE TABLE local_chat_filter_members (
      owner_id TEXT NOT NULL,
      filter_id TEXT NOT NULL,
      chat_key TEXT NOT NULL,
      PRIMARY KEY (owner_id, filter_id, chat_key),
      FOREIGN KEY (owner_id, filter_id)
        REFERENCES local_chat_filters (owner_id, id) ON DELETE CASCADE
    );`,
    // Conflict clauses do not cover foreign keys, so orphans are skipped here.
    copy: `INSERT OR IGNORE INTO main.local_chat_filter_members
      (owner_id, filter_id, chat_key)
      SELECT m.owner_id, m.filter_id, m.chat_key
      FROM legacy.local_chat_filter_members AS m
      WHERE EXISTS (SELECT 1 FROM main.local_chat_filters AS f
        WHERE f.owner_id = m.owner_id AND f.id = m.filter_id);`,
  },
  {
    name: "pending_chat_selection",
    create: `CREATE TABLE pending_chat_selection (
      control_origin TEXT NOT NULL,
      owner_id TEXT NOT NULL,
      group_id TEXT NOT NULL,
      operation_id TEXT NOT NULL,
      payload TEXT NOT NULL,
      PRIMARY KEY (control_origin, owner_id, group_id),
      CHECK (length(control_origin) > 0),
      CHECK (length(owner_id) > 0),
      CHECK (length(group_id) > 0),
      CHECK (length(operation_id) > 0),
      CHECK (length(payload) BETWEEN 1 AND 1048576)
    );`,
    copy: `INSERT OR IGNORE INTO main.pending_chat_selection
      (control_origin, owner_id, group_id, operation_id, payload)
      SELECT control_origin, owner_id, group_id, operation_id, payload
      FROM legacy.pending_chat_selection;`,
  },
  {
    name: "pending_group_creation",
    create: `CREATE TABLE pending_group_creation (
      control_origin TEXT NOT NULL,
      owner_id TEXT NOT NULL,
      operation_id TEXT NOT NULL,
      name TEXT NOT NULL,
      PRIMARY KEY (control_origin, owner_id),
      CHECK (length(control_origin) > 0),
      CHECK (length(owner_id) > 0),
      CHECK (length(operation_id) > 0),
      CHECK (length(name) BETWEEN 1 AND 120)
    );`,
    copy: `INSERT OR IGNORE INTO main.pending_group_creation
      (control_origin, owner_id, operation_id, name)
      SELECT control_origin, owner_id, operation_id, name
      FROM legacy.pending_group_creation;`,
  },
  {
    name: "composer_drafts",
    create: `CREATE TABLE composer_drafts (
      draft_key TEXT PRIMARY KEY,
      body TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );`,
    copy: `INSERT OR IGNORE INTO main.composer_drafts
      (draft_key, body, updated_at)
      SELECT draft_key, body, updated_at FROM legacy.composer_drafts;`,
  },
];

// Database files still to delete; removing one is retried on every open.
const pendingFileRemovals = `CREATE TABLE pending_file_removals (
  name TEXT PRIMARY KEY CHECK (length(name) > 0)
);`;

/** Migration 1: create the tables and move their rows out of the legacy file. */
const adoptLegacyTables: Migration = async (db, driver, commit) => {
  await db.runAsync("ATTACH DATABASE ? AS legacy", driver.path(LEGACY_DB_FILE));
  try {
    // Leaving WAL checkpoints the legacy log into its main file first.
    await db.execAsync("PRAGMA legacy.journal_mode = DELETE;");
    const present = new Set(
      (
        await db.getAllAsync<{ name: string }>(
          "SELECT name FROM legacy.sqlite_master WHERE type = 'table'",
        )
      ).map((row: r<{ name: string }>) => row.name),
    );
    const copies = adoptedTables
      .filter((table: r<AdoptedTable>) => present.has(table.name))
      .map((table: r<AdoptedTable>) => table.copy);
    await commit(async () => {
      await db.execAsync(
        [
          ...adoptedTables.map((table: r<AdoptedTable>) => table.create),
          pendingFileRemovals,
          ...copies,
        ].join("\n"),
      );
      await db.runAsync(
        "INSERT INTO pending_file_removals (name) VALUES (?)",
        LEGACY_DB_FILE,
      );
    });
  } finally {
    await db.execAsync("DETACH DATABASE legacy;");
  }
};

/**
 * Migration 2: where this phone stands in each account's change feed (C120):
 * the cursor the API last returned, per API origin and account.
 */
const addChangeFeedCursors: Migration = (db, _driver, commit) =>
  commit(() =>
    db.execAsync(`CREATE TABLE change_feed_cursors (
      control_origin TEXT NOT NULL,
      owner_id TEXT NOT NULL,
      cursor TEXT NOT NULL,
      PRIMARY KEY (control_origin, owner_id),
      CHECK (length(control_origin) > 0),
      CHECK (length(owner_id) > 0),
      CHECK (length(cursor) BETWEEN 1 AND 16)
    );`),
  );

/**
 * Migration 3: free groups are gone (C125), so the local filter tables are
 * dropped with their rows. They held only this phone's pre-release filters.
 * The members go first: they reference their filter.
 */
const dropLocalChatFilters: Migration = (db, _driver, commit) =>
  commit(() =>
    db.execAsync(`DROP TABLE IF EXISTS local_chat_filter_members;
      DROP TABLE IF EXISTS local_chat_filters;`),
  );

/**
 * Migration 4: the searches a person made (M13), so Search offers them again
 * after the app restarts. They stay on this phone, in the one database that
 * erasing the account removes. `scope` is "all" or a chat key; a query is one
 * row per scope however its case was typed.
 */
const addRecentSearches: Migration = (db, _driver, commit) =>
  commit(() =>
    db.execAsync(`CREATE TABLE recent_searches (
      scope TEXT NOT NULL,
      query TEXT NOT NULL COLLATE NOCASE,
      searched_at INTEGER NOT NULL,
      PRIMARY KEY (scope, query),
      CHECK (length(scope) BETWEEN 1 AND 64),
      CHECK (length(query) BETWEEN 1 AND 256),
      CHECK (searched_at >= 0)
    );
    CREATE INDEX recent_searches_newest ON recent_searches (scope, searched_at DESC);`),
  );

/**
 * Migration 5: a Space being created, with what its follow-ups need, kept until each is confirmed (C131). The
 * `request` holds the choices (name, chats, icon, invitations, link) and `progress` how far the creation got, so a
 * killed app carries on with the same operation and the same Space. It replaces `pending_group_creation`, which
 * held only an operation id and a name. Its rows are dropped, not carried over: they are creations the server never
 * confirmed, with no chats chosen, and the new flow would send them again as Spaces nobody asked for.
 */
const addSpaceCreation: Migration = (db, _driver, commit) =>
  commit(() =>
    db.execAsync(`DROP TABLE IF EXISTS pending_group_creation;
    CREATE TABLE space_creation (
      control_origin TEXT NOT NULL,
      owner_id TEXT NOT NULL,
      operation_id TEXT NOT NULL,
      request TEXT NOT NULL,
      progress TEXT,
      PRIMARY KEY (control_origin, owner_id),
      CHECK (length(control_origin) > 0),
      CHECK (length(owner_id) > 0),
      CHECK (length(operation_id) > 0),
      CHECK (length(request) BETWEEN 2 AND 8388608),
      CHECK (progress IS NULL OR length(progress) BETWEEN 2 AND 1048576)
    );`),
  );

/**
 * Migration 6 (C131): where the first run stands on this phone, so a killed
 * app resumes on the screen it was on and the About You name stays until it
 * is saved. One row per API origin: the signed-in account that is going
 * through the first run, the step it is on, the steps behind it, the name
 * typed so far, and whether the first run ended. Another account's row is
 * replaced when it starts.
 */
const addFirstRunProgress: Migration = (db, _driver, commit) =>
  commit(() =>
    db.execAsync(`CREATE TABLE first_run_progress (
      control_origin TEXT NOT NULL PRIMARY KEY,
      owner_id TEXT NOT NULL,
      current_step TEXT NOT NULL,
      done_steps TEXT NOT NULL,
      name_draft TEXT NOT NULL,
      finished INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      CHECK (length(control_origin) > 0),
      CHECK (length(owner_id) > 0),
      CHECK (length(current_step) BETWEEN 1 AND 32),
      CHECK (length(done_steps) <= 256),
      CHECK (length(name_draft) <= 120),
      CHECK (finished IN (0, 1)),
      CHECK (updated_at >= 0)
    );`),
  );

/**
 * Migration 7 (C146, X1): what the phone last knew of the server's answers that carry no message or memory text, so a
 * cold start draws them at once and revalidates (the account's name, email and providers, the Spaces with their plans
 * and roles, each Space's chat selection, a chat's memory count) and how many rows each native group last had. One
 * row per entry: `entry` is `q:` and the query's key, or `rows:` and a group's name; `value` is its JSON; `app_version`
 * discards what an older build wrote in another shape. Sign-out removes every `q:` row.
 */
const addLastKnown: Migration = (db, _driver, commit) =>
  commit(() =>
    db.execAsync(`CREATE TABLE last_known (
      entry TEXT NOT NULL PRIMARY KEY,
      value TEXT NOT NULL,
      app_version TEXT NOT NULL,
      CHECK (length(entry) BETWEEN 1 AND 512),
      CHECK (length(value) <= 1048576),
      CHECK (length(app_version) BETWEEN 1 AND 32)
    );`),
  );

/** Ordered schema steps; step i takes `PRAGMA user_version` from i to i + 1. */
export const migrations: readonly Migration[] = [
  adoptLegacyTables,
  addChangeFeedCursors,
  dropLocalChatFilters,
  addRecentSearches,
  addSpaceCreation,
  addFirstRunProgress,
  addLastKnown,
];
