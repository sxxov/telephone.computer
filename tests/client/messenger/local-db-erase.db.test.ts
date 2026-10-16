import { afterEach, beforeEach, expect, test } from "bun:test";
import { readdirSync, rmSync } from "node:fs";
import { eraseLocalDatabaseFile } from "../../../packages/client/messenger/src/db/erase";
import {
  LOCAL_DB_FILE,
  openLocalDatabase,
} from "../../../packages/client/messenger/src/db/open";
import { makeTempDir } from "../../support/tmp";
import { fileSqliteDriver } from "./sqlite-driver";

// Deleting the app's local database when the account is deleted (M10,
// P3-15): drafts, pending operations and the change feed's cursors go, with the files
// SQLite keeps beside the database.

let root: string;

beforeEach(async () => {
  root = await makeTempDir("local-db-erase-");
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

// What is left in the directory. The -shm index holds no rows, and some SQLite
// builds leave it (local-db.db.test.ts), so it does not count.
const files = () =>
  readdirSync(root)
    .filter((name: string) => !name.endsWith("-shm"))
    .sort();

test("an open database, its WAL files and everything in it are deleted, and the next open is empty", async () => {
  const driver = fileSqliteDriver(root);
  const db = await openLocalDatabase(driver);
  await db.runAsync(
    "INSERT INTO composer_drafts (draft_key, body, updated_at) VALUES (?, ?, ?)",
    "draft",
    "{}",
    "2026-10-14T00:00:00.000Z",
  );
  await db.runAsync(
    "INSERT INTO change_feed_cursors (control_origin, owner_id, cursor) VALUES (?, ?, ?)",
    "https://api.example.test",
    "user",
    "17",
  );
  // The WAL file exists while the database is open, as on the phone.
  expect(files()).toEqual([LOCAL_DB_FILE, `${LOCAL_DB_FILE}-wal`]);

  await eraseLocalDatabaseFile(driver, db);
  expect(files()).toEqual([]);
  // The connection was closed: the erase does not leave one writing the deleted file.
  await expect(db.getFirstAsync("SELECT 1")).rejects.toThrow();

  const fresh = await openLocalDatabase(driver);
  expect(
    await fresh.getAllAsync("SELECT draft_key FROM composer_drafts"),
  ).toEqual([]);
  expect(
    await fresh.getAllAsync("SELECT cursor FROM change_feed_cursors"),
  ).toEqual([]);
  await fresh.closeAsync();
});

test("a database no one opened in this run is deleted too", async () => {
  const driver = fileSqliteDriver(root);
  const earlier = await openLocalDatabase(driver);
  await earlier.runAsync(
    "INSERT INTO composer_drafts (draft_key, body, updated_at) VALUES (?, ?, ?)",
    "draft",
    "{}",
    "2026-10-14T00:00:00.000Z",
  );
  await earlier.closeAsync();
  expect(files()).toContain(LOCAL_DB_FILE);

  await eraseLocalDatabaseFile(driver, undefined);
  expect(files()).toEqual([]);
  // With no database at all there is still one to open, and nothing to erase it of.
  await eraseLocalDatabaseFile(driver, undefined);
  expect(files()).toEqual([]);
});
