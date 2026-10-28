import { afterEach, beforeEach, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { LastKnownStore } from "../../../packages/client/messenger/src/data/last-known";
import { SQLiteLastKnownPersistence } from "../../../packages/client/messenger/src/data/last-known-persistence";
import { openLocalDatabase } from "../../../packages/client/messenger/src/db/open";
import type { SqliteConnection } from "../../../packages/client/messenger/src/db/sqlite";
import { makeTempDir } from "../../support/tmp";
import { fileSqliteDriver } from "./sqlite-driver";

// The first screen of the Chats list's rows is kept on the phone (C146, LAUNCH-7): the next launch draws them in its first
// frame while the phone's own read is out. They live in the phone's local database, never leave it, and go with the person.

let directory: string;
let db: SqliteConnection;

beforeEach(async () => {
  directory = await makeTempDir("last-known-chat-rows-");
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

test("the rows come back after a restart, and the newest answer is the one kept", async () => {
  const first = await open();
  first.setChatRows("all", '[{"chatKey":"a"}]');
  first.setChatRows("all", '[{"chatKey":"b"}]');
  await settle();
  expect((await open()).chatRows("all")).toBe('[{"chatKey":"b"}]');
});

test("signing out removes them from the phone; a build that wrote them differently loses them", async () => {
  const first = await open("1.0+1");
  first.setChatRows("all", "[]");
  await settle();
  first.forget();
  await settle();
  expect((await open("1.0+1")).chatRows("all")).toBeNull();
  first.setChatRows("all", "[]");
  await settle();
  expect((await open("1.0+2")).chatRows("all")).toBeNull();
});

test("signing out keeps what says nothing about a person: how many rows each list had", async () => {
  const first = await open();
  first.setRows("chats.rows", 5);
  first.setChatRows("all", "[]");
  first.forget();
  await settle();
  const second = await open();
  expect(second.rows("chats.rows", 0)).toBe(5);
  expect(second.chatRows("all")).toBeNull();
});
