import { afterEach, beforeEach, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { SQLiteFirstRunPersistence } from "../../../packages/client/messenger/src/features/auth/first-run-persistence";
import { FirstRunRecordStore } from "../../../packages/client/messenger/src/features/auth/first-run-store";
import { openLocalDatabase } from "../../../packages/client/messenger/src/db/open";
import type { SqliteConnection } from "../../../packages/client/messenger/src/db/sqlite";
import { makeTempDir } from "../../support/tmp";
import { fileSqliteDriver } from "./sqlite-driver";

// The first run's record in the local database (migration 6, C131): written as
// the person goes, read after a restart, and one row per API origin.

let directory: string;
let db: SqliteConnection;
const ORIGIN = "https://api.test";

beforeEach(async () => {
  directory = await makeTempDir("first-run-progress-");
  db = await openLocalDatabase(fileSqliteDriver(directory));
});

afterEach(async () => {
  await db.closeAsync();
  rmSync(directory, { recursive: true, force: true });
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

test("a killed app resumes the record it left: step, steps done and the name typed", async () => {
  const first = new FirstRunRecordStore();
  await first.attach(new SQLiteFirstRunPersistence(db), ORIGIN, (error) => {
    throw error;
  });
  first.bind("owner-a");
  first.setName("Aisha");
  first.visit("how-it-works");
  first.visit("about-you");
  await settle();
  // A restart: a new store over the same file.
  const second = new FirstRunRecordStore();
  await second.attach(new SQLiteFirstRunPersistence(db), ORIGIN, (error) => {
    throw error;
  });
  expect(second.snapshot()).toEqual({
    loaded: true,
    record: {
      owner: "owner-a",
      currentStep: "about-you",
      doneSteps: ["how-it-works"],
      nameDraft: "Aisha",
      finished: false,
    },
  });
  expect(second.savedName("owner-a")).toBe("Aisha");
});

test("there is one record per origin: another account's first run replaces it, and the end is kept", async () => {
  const persistence = new SQLiteFirstRunPersistence(db, () => 42);
  const store = new FirstRunRecordStore();
  await store.attach(persistence, ORIGIN, () => undefined);
  store.bind("owner-a");
  store.visit("first-space");
  await settle();
  store.bind("owner-b");
  store.visit("how-it-works");
  await settle();
  expect(await persistence.load(ORIGIN)).toMatchObject({
    owner: "owner-b",
    currentStep: "how-it-works",
    doneSteps: [],
  });
  store.finish();
  await settle();
  expect(await persistence.load(ORIGIN)).toMatchObject({ finished: true });
  expect(await persistence.load("https://other.test")).toBeNull();
  expect(
    await db.getAllAsync("SELECT updated_at FROM first_run_progress"),
  ).toEqual([{ updated_at: 42 }]);
});

test("a record with a step this app does not know is not trusted", async () => {
  await db.runAsync(
    "INSERT INTO first_run_progress VALUES (?, 'owner-a', 'a-later-step', 'how-it-works,a-later-step', 'Aisha', 0, 1)",
    ORIGIN,
  );
  expect(await new SQLiteFirstRunPersistence(db).load(ORIGIN)).toBeNull();
});

test("migration 6 adds the first run's record to a database from before it and keeps everything else", async () => {
  await db.runAsync(
    "INSERT INTO composer_drafts VALUES ('kept', 'text', '2026-10-04')",
  );
  // The database as migration 5 left it.
  await db.execAsync(
    "DROP TABLE first_run_progress; DROP TABLE last_known; PRAGMA user_version = 5;",
  );
  await db.closeAsync();
  db = await openLocalDatabase(fileSqliteDriver(directory));
  expect(await db.getAllAsync("SELECT draft_key FROM composer_drafts")).toEqual(
    [{ draft_key: "kept" }],
  );
  const insert = (values: string) =>
    db.runAsync(`INSERT INTO first_run_progress VALUES ${values}`);
  await insert("('https://a.test', 'owner-a', 'about-you', '', 'Aisha', 0, 1)");
  // One row per origin, with an owner, a step, and a flag that is 0 or 1.
  await expect(
    insert("('https://a.test', 'owner-b', 'about-you', '', '', 0, 1)"),
  ).rejects.toThrow();
  await expect(
    insert("('https://b.test', '', 'about-you', '', '', 0, 1)"),
  ).rejects.toThrow();
  await expect(
    insert("('https://b.test', 'owner-a', '', '', '', 0, 1)"),
  ).rejects.toThrow();
  await expect(
    insert("('https://b.test', 'owner-a', 'about-you', '', '', 2, 1)"),
  ).rejects.toThrow();
  await expect(
    insert(
      `('https://b.test', 'owner-a', 'about-you', '', '${"x".repeat(121)}', 0, 1)`,
    ),
  ).rejects.toThrow();
});
