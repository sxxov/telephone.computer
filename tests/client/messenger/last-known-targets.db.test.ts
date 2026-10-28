import { afterEach, beforeEach, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { LastKnownStore } from "../../../packages/client/messenger/src/data/last-known";
import { SQLiteLastKnownPersistence } from "../../../packages/client/messenger/src/data/last-known-persistence";
import { openLocalDatabase } from "../../../packages/client/messenger/src/db/open";
import type { SqliteConnection } from "../../../packages/client/messenger/src/db/sqlite";
import { makeTempDir } from "../../support/tmp";
import { fileSqliteDriver } from "./sqlite-driver";

// The replyable targets of the newest chats are kept on the phone beside the other last-known answers (C146, X1; a message
// once replyable stays so, C24): a cold open draws the suggestion groups' places on the push. Ids only, never message text.

let directory: string;
let db: SqliteConnection;

beforeEach(async () => {
  directory = await makeTempDir("last-known-targets-");
  db = await openLocalDatabase(fileSqliteDriver(directory));
});

afterEach(async () => {
  await db.closeAsync();
  rmSync(directory, { recursive: true, force: true });
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 30));

async function open(version = "1.0+1") {
  const store = new LastKnownStore();
  await store.open(new SQLiteLastKnownPersistence(db), version, (error) => {
    throw error;
  });
  return store;
}

test("a chat's targets come back after a restart, and only the newest chats are kept", async () => {
  const first = await open();
  first.setTargets("u|g|a", '[{"id":"a"}]', 2);
  first.setTargets("u|g|b", '[{"id":"b"}]', 2);
  first.setTargets("u|g|c", '[{"id":"c"}]', 2);
  // Writing a chat again makes it the newest; a chat past the limit is removed here and from the table.
  first.setTargets("u|g|c", '[{"id":"c2"}]', 2);
  expect(first.targets("u|g|a")).toBeNull();
  await settle();
  const second = await open();
  expect(second.targets("u|g|a")).toBeNull();
  expect(second.targets("u|g|b")).toBe('[{"id":"b"}]');
  expect(second.targets("u|g|c")).toBe('[{"id":"c2"}]');
  const kept = await db.getAllAsync<{ entry: string }>(
    "SELECT entry FROM last_known ORDER BY entry",
  );
  expect(kept.map((row) => row.entry)).toEqual([
    "targets:order",
    "targets:u|g|b",
    "targets:u|g|c",
  ]);
});

test("signing out removes every chat's targets; a build that wrote them differently loses them", async () => {
  const first = await open("1.0+1");
  first.setTargets("u|g|a", "[]", 50);
  await settle();
  first.forget();
  await settle();
  expect((await open("1.0+1")).targets("u|g|a")).toBeNull();
  first.setTargets("u|g|a", "[]", 50);
  await settle();
  expect((await open("1.0+2")).targets("u|g|a")).toBeNull();
});
