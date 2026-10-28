import { afterEach, beforeEach, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { copyFileSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { openLocalDatabase } from "../../../packages/client/messenger/src/db/open";
import type { SqliteConnection } from "../../../packages/client/messenger/src/db/sqlite";
import { SQLiteDraftPersistence } from "../../../packages/client/messenger/src/data/draft-persistence";
import { makeTempDir } from "../../support/tmp";
import { fileSqliteDriver } from "./sqlite-driver";

// The files on the phone: the versioned database and the one it replaces.
const LOCAL_DB_FILE = "telephone.computer.db";
const LEGACY_DB_FILE = "telephone-local.db";

// Every table of the current schema, and its version. The local filter tables
// of free groups were adopted by migration 1 and dropped by migration 3 (C125);
// the pending group creation was adopted too and replaced by migration 5 (C131).
const TABLES = [
  "change_feed_cursors",
  "composer_drafts",
  "pending_chat_selection",
  "pending_file_removals",
  "recent_searches",
  "first_run_progress",
  "last_known",
  "space_creation",
].sort();
const FILTER_TABLES = ["local_chat_filter_members", "local_chat_filters"];
const CURRENT_VERSION = 7;

// The definitions the four legacy modules created in telephone-local.db.
const LEGACY_SCHEMA = `
  CREATE TABLE local_chat_filters (owner_id TEXT NOT NULL, id TEXT NOT NULL,
    name TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY (owner_id, id),
    CHECK (length(name) BETWEEN 1 AND 120));
  CREATE TABLE local_chat_filter_members (owner_id TEXT NOT NULL,
    filter_id TEXT NOT NULL, chat_key TEXT NOT NULL,
    PRIMARY KEY (owner_id, filter_id, chat_key),
    FOREIGN KEY (owner_id, filter_id)
      REFERENCES local_chat_filters (owner_id, id) ON DELETE CASCADE);
  CREATE TABLE pending_chat_selection (control_origin TEXT NOT NULL,
    owner_id TEXT NOT NULL, group_id TEXT NOT NULL, operation_id TEXT NOT NULL,
    payload TEXT NOT NULL, PRIMARY KEY (control_origin, owner_id, group_id));
  CREATE TABLE pending_group_creation (control_origin TEXT NOT NULL,
    owner_id TEXT NOT NULL, operation_id TEXT NOT NULL, name TEXT NOT NULL,
    PRIMARY KEY (control_origin, owner_id));
  CREATE TABLE composer_drafts (draft_key TEXT PRIMARY KEY, body TEXT NOT NULL,
    updated_at TEXT NOT NULL);`;

const LEGACY_ROWS = `
  INSERT INTO local_chat_filters VALUES
    ('owner-a', 'filter-a', 'Family', '2026-10-01T00:00:00.000Z'),
    ('owner-a', 'filter-b', 'Work', '2026-10-02T00:00:00.000Z');
  INSERT INTO local_chat_filter_members VALUES
    ('owner-a', 'filter-a', 'chat-1'), ('owner-a', 'filter-b', 'chat-2'),
    ('owner-a', 'filter-gone', 'chat-3');
  INSERT INTO pending_chat_selection VALUES
    ('https://control.example.test', 'owner-a', 'group-a', 'operation-a', '{}');
  INSERT INTO pending_group_creation VALUES
    ('https://control.example.test', 'owner-a', 'operation-b', 'Friends');
  INSERT INTO composer_drafts VALUES
    ('["owner-a","chat"]', '{"text":"saved"}', '2026-10-03T00:00:00.000Z');`;

let directory: string;
let opened: SqliteConnection[];

beforeEach(async () => {
  directory = await makeTempDir("local-db-");
  opened = [];
});

afterEach(async () => {
  for (const db of opened) await db.closeAsync();
  rmSync(directory, { recursive: true, force: true });
});

async function open(): Promise<SqliteConnection> {
  const db = await openLocalDatabase(fileSqliteDriver(directory));
  opened.push(db);
  return db;
}

async function close(db: SqliteConnection): Promise<void> {
  opened = opened.filter((item: SqliteConnection) => item !== db);
  await db.closeAsync();
}

function files(): string[] {
  return readdirSync(directory).sort();
}

// Legacy files that can hold rows. The -shm index holds none, and some SQLite
// builds (macOS's, which bun uses here) leave it when a database leaves WAL.
function legacyFiles(): string[] {
  return files().filter(
    (name: string) => name.startsWith(LEGACY_DB_FILE) && !name.endsWith("-shm"),
  );
}

async function version(db: SqliteConnection): Promise<number | undefined> {
  return (
    await db.getFirstAsync<{ user_version: number }>("PRAGMA user_version")
  )?.user_version;
}

async function tables(db: SqliteConnection): Promise<string[]> {
  const rows = await db.getAllAsync<{ name: string }>(
    "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name",
  );
  return rows.map((row: r<{ name: string }>) => row.name);
}

async function rows(db: SqliteConnection, sql: string): Promise<unknown[]> {
  return db.getAllAsync(sql);
}

// A legacy file as a crash left it: rows still in the WAL, not checkpointed.
function writeLegacyFile(): void {
  const source = join(directory, "source.db");
  const legacy = new Database(source);
  legacy.exec("PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0;");
  legacy.exec(LEGACY_SCHEMA);
  legacy.exec(LEGACY_ROWS);
  copyFileSync(source, join(directory, LEGACY_DB_FILE));
  copyFileSync(`${source}-wal`, join(directory, `${LEGACY_DB_FILE}-wal`));
  legacy.close();
  rmSync(source);
}

test("the migrations build the schema in an empty database and leave no legacy file", async () => {
  const db = await open();
  expect(await version(db)).toBe(CURRENT_VERSION);
  expect(await tables(db)).toEqual(TABLES);
  for (const table of TABLES)
    expect(await rows(db, `SELECT * FROM ${table}`)).toEqual([]);
  expect(legacyFiles()).toEqual([]);
  expect(files().every((name: string) => name.startsWith(LOCAL_DB_FILE))).toBe(
    true,
  );
});

test("migration 1 moves every legacy row, including unflushed WAL rows, then deletes the file", async () => {
  writeLegacyFile();
  const db = await open();
  expect(await version(db)).toBe(CURRENT_VERSION);
  expect(
    await rows(db, "SELECT group_id, operation_id FROM pending_chat_selection"),
  ).toEqual([{ group_id: "group-a", operation_id: "operation-a" }]);
  // The pending group creation was adopted by migration 1 and dropped by migration 5.
  expect(await rows(db, "SELECT * FROM space_creation")).toEqual([]);
  expect(await new SQLiteDraftPersistence(db).load()).toEqual([
    { key: '["owner-a","chat"]', body: '{"text":"saved"}' },
  ]);
  expect(await rows(db, "SELECT * FROM pending_file_removals")).toEqual([]);
  expect(legacyFiles()).toEqual([]);
  // The legacy filters were copied by migration 1 and dropped by migration 3.
  expect(await tables(db)).toEqual(TABLES);
});

test("reopening keeps the rows and applies no migration twice", async () => {
  writeLegacyFile();
  const first = await open();
  await first.runAsync(
    "INSERT INTO composer_drafts VALUES ('new', 'later', '2026-10-04')",
  );
  await close(first);
  writeLegacyFile();
  const second = await open();
  expect(await version(second)).toBe(CURRENT_VERSION);
  expect(
    await rows(
      second,
      "SELECT draft_key FROM composer_drafts ORDER BY draft_key",
    ),
  ).toEqual([{ draft_key: '["owner-a","chat"]' }, { draft_key: "new" }]);
  // A legacy file that appears later is never read again.
  expect(legacyFiles()).toEqual([LEGACY_DB_FILE, `${LEGACY_DB_FILE}-wal`]);
});

test("a removal interrupted after the copy finishes on the next open", async () => {
  const first = await open();
  // As if the app stopped after committing migration 1, with or without the
  // file deleted.
  await first.runAsync(
    "INSERT INTO pending_file_removals (name) VALUES (?)",
    LEGACY_DB_FILE,
  );
  await close(first);
  const second = await open();
  expect(await rows(second, "SELECT * FROM pending_file_removals")).toEqual([]);
  await second.runAsync(
    "INSERT INTO pending_file_removals (name) VALUES (?)",
    LEGACY_DB_FILE,
  );
  await close(second);
  writeLegacyFile();
  const third = await open();
  expect(await rows(third, "SELECT * FROM pending_file_removals")).toEqual([]);
  expect(legacyFiles()).toEqual([]);
});

test("a database written by a newer app keeps its version and opens", async () => {
  const first = await open();
  await first.execAsync("PRAGMA user_version = 8;");
  await close(first);
  const second = await open();
  expect(await version(second)).toBe(8);
  expect(await tables(second)).toEqual(TABLES);
});

test("migration 2 adds the change feed cursors to a database from before it", async () => {
  const first = await open();
  await first.runAsync(
    "INSERT INTO composer_drafts VALUES ('kept', 'text', '2026-10-04')",
  );
  // The database as migration 1 left it.
  await first.execAsync(
    "DROP TABLE change_feed_cursors; DROP TABLE recent_searches; DROP TABLE space_creation; DROP TABLE first_run_progress; DROP TABLE last_known; PRAGMA user_version = 1;",
  );
  await close(first);
  const second = await open();
  expect(await version(second)).toBe(CURRENT_VERSION);
  expect(await tables(second)).toEqual(TABLES);
  expect(await rows(second, "SELECT draft_key FROM composer_drafts")).toEqual([
    { draft_key: "kept" },
  ]);
});

test("migration 3 drops the local filter tables of free groups with their rows and keeps everything else", async () => {
  const first = await open();
  await first.runAsync(
    "INSERT INTO composer_drafts VALUES ('kept', 'text', '2026-10-04')",
  );
  // The database as migration 2 left it: filters, their members, and a draft.
  await first.execAsync(`
    CREATE TABLE local_chat_filters (owner_id TEXT NOT NULL, id TEXT NOT NULL,
      name TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY (owner_id, id));
    CREATE TABLE local_chat_filter_members (owner_id TEXT NOT NULL,
      filter_id TEXT NOT NULL, chat_key TEXT NOT NULL,
      PRIMARY KEY (owner_id, filter_id, chat_key),
      FOREIGN KEY (owner_id, filter_id)
        REFERENCES local_chat_filters (owner_id, id) ON DELETE CASCADE);
    INSERT INTO local_chat_filters VALUES ('owner-a', 'filter-a', 'Family', '2026-10-01');
    INSERT INTO local_chat_filter_members VALUES ('owner-a', 'filter-a', 'chat-1');
    DROP TABLE recent_searches;
    DROP TABLE space_creation; DROP TABLE first_run_progress; DROP TABLE last_known;
    PRAGMA user_version = 2;`);
  expect(await tables(first)).toEqual(
    [
      ...TABLES.filter(
        (name) =>
          name !== "recent_searches" &&
          name !== "space_creation" &&
          name !== "first_run_progress" &&
          name !== "last_known",
      ),
      ...FILTER_TABLES,
    ].sort(),
  );
  await close(first);
  const second = await open();
  expect(await version(second)).toBe(CURRENT_VERSION);
  expect(await tables(second)).toEqual(TABLES);
  expect(await rows(second, "SELECT draft_key FROM composer_drafts")).toEqual([
    { draft_key: "kept" },
  ]);
  // Opened again, nothing is left to drop and nothing fails.
  await close(second);
  const third = await open();
  expect(await version(third)).toBe(CURRENT_VERSION);
  expect(await tables(third)).toEqual(TABLES);
});

test("migration 4 adds the recent searches to a database from before it and keeps everything else", async () => {
  const first = await open();
  await first.runAsync(
    "INSERT INTO composer_drafts VALUES ('kept', 'text', '2026-10-04')",
  );
  // The database as migration 3 left it.
  await first.execAsync(
    "DROP TABLE recent_searches; DROP TABLE space_creation; DROP TABLE first_run_progress; DROP TABLE last_known; PRAGMA user_version = 3;",
  );
  await close(first);
  const second = await open();
  expect(await version(second)).toBe(CURRENT_VERSION);
  expect(await tables(second)).toEqual(TABLES);
  expect(await rows(second, "SELECT draft_key FROM composer_drafts")).toEqual([
    { draft_key: "kept" },
  ]);
  // A query is one row per scope whatever its case, is never empty, and has a scope.
  await second.runAsync(
    "INSERT INTO recent_searches VALUES ('all', 'Clinic', 1)",
  );
  await expect(
    second.runAsync("INSERT INTO recent_searches VALUES ('all', 'clinic', 2)"),
  ).rejects.toThrow();
  await second.runAsync(
    "INSERT INTO recent_searches VALUES ('chat', 'clinic', 2)",
  );
  await expect(
    second.runAsync("INSERT INTO recent_searches VALUES ('all', '', 3)"),
  ).rejects.toThrow();
  await expect(
    second.runAsync("INSERT INTO recent_searches VALUES ('', 'x', 3)"),
  ).rejects.toThrow();
  await expect(
    second.runAsync("INSERT INTO recent_searches VALUES ('all', 'x', -1)"),
  ).rejects.toThrow();
});

test("migration 5 replaces the pending group creation with the saved Space creation, drops its unconfirmed rows and keeps everything else", async () => {
  const first = await open();
  await first.runAsync(
    "INSERT INTO composer_drafts VALUES ('kept', 'text', '2026-10-04')",
  );
  // The database as migration 4 left it: a creation the server never confirmed.
  await first.execAsync(`
    DROP TABLE space_creation; DROP TABLE first_run_progress; DROP TABLE last_known;
    CREATE TABLE pending_group_creation (control_origin TEXT NOT NULL,
      owner_id TEXT NOT NULL, operation_id TEXT NOT NULL, name TEXT NOT NULL,
      PRIMARY KEY (control_origin, owner_id));
    INSERT INTO pending_group_creation VALUES
      ('https://control.example.test', 'owner-a', 'operation-b', 'Friends');
    PRAGMA user_version = 4;`);
  await close(first);
  const second = await open();
  expect(await version(second)).toBe(CURRENT_VERSION);
  expect(await tables(second)).toEqual(TABLES);
  expect(await rows(second, "SELECT * FROM space_creation")).toEqual([]);
  expect(await rows(second, "SELECT draft_key FROM composer_drafts")).toEqual([
    { draft_key: "kept" },
  ]);
  // One creation per origin and account, with an operation id and a request, and a progress that is null or a record.
  const insert = (extra: string) =>
    second.runAsync(`INSERT INTO space_creation VALUES ${extra}`);
  await insert("('https://a.test', 'owner-a', 'operation-1', '{}', NULL)");
  await insert("('https://a.test', 'owner-b', 'operation-2', '{}', '{}')");
  await expect(
    insert("('https://a.test', 'owner-a', 'operation-3', '{}', NULL)"),
  ).rejects.toThrow();
  await expect(
    insert("('https://a.test', 'owner-c', '', '{}', NULL)"),
  ).rejects.toThrow();
  await expect(
    insert("('https://a.test', 'owner-c', 'operation-4', '', NULL)"),
  ).rejects.toThrow();
  await expect(
    insert("('https://a.test', 'owner-c', 'operation-4', '{}', '')"),
  ).rejects.toThrow();
});
