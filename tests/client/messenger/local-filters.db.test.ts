import { afterEach, beforeEach, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import {
  canonicalChatKey,
  type CanonicalChatRef,
} from "@common/contracts/source";
import {
  ALL_CHATS_ID,
  LocalGroups,
} from "../../../packages/client/messenger/src/data/groups";
import { openLocalDatabase } from "../../../packages/client/messenger/src/db/open";
import type { SqliteConnection } from "../../../packages/client/messenger/src/db/sqlite";
import { LOCAL_FILTER_MEMBER_PAGE } from "../../../packages/client/messenger/src/limits";
import { makeTempDir } from "../../support/tmp";
import { fileSqliteDriver } from "./sqlite-driver";

const OWNER = "device-local-profile-v1";

let directory: string;
let opened: SqliteConnection[];

beforeEach(async () => {
  directory = await makeTempDir("local-filters-");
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

async function reopen(db: SqliteConnection): Promise<SqliteConnection> {
  opened = opened.filter((item: SqliteConnection) => item !== db);
  await db.closeAsync();
  return open();
}

function chatRef(index: number): CanonicalChatRef {
  return {
    network: "whatsapp",
    accountId: "account-a",
    conversationId: `chat-${String(index)}`,
  };
}

test("All Chats is always first and cannot be deleted or edited (C46)", async () => {
  const groups = new LocalGroups(await open());
  expect(await groups.list(OWNER)).toEqual([
    { id: ALL_CHATS_ID, name: "All Chats", kind: "all" },
  ]);
  expect(await groups.delete(OWNER, ALL_CHATS_ID)).toBe("all_chats");
  expect(await groups.setIncluded(OWNER, ALL_CHATS_ID, chatRef(1), false)).toBe(
    "all_chats",
  );
  const [allChats] = await groups.list(OWNER);
  expect(allChats).toEqual({
    id: ALL_CHATS_ID,
    name: "All Chats",
    kind: "all",
  });
});

test("local filters live in the phone's database and survive a restart (C29)", async () => {
  let db = await open();
  let groups = new LocalGroups(db);
  const family = await groups.create(OWNER, "  Family  ");
  const work = await groups.create(OWNER, "Work");
  expect(family).toMatch(/^[0-9a-f]{32}$/);
  expect(family).not.toBe(work);
  await expect(groups.create(OWNER, "   ")).rejects.toThrow(
    "between 1 and 120 characters",
  );
  expect(await groups.setIncluded(OWNER, family, chatRef(1), true)).toBe(
    "changed",
  );
  expect(await groups.setIncluded(OWNER, family, chatRef(1), true)).toBe(
    "changed",
  );
  expect(await groups.setIncluded(OWNER, work, chatRef(2), true)).toBe(
    "changed",
  );
  db = await reopen(db);
  groups = new LocalGroups(db);
  expect(
    (await groups.list(OWNER)).map(
      (filter: r<{ name: string }>) => filter.name,
    ),
  ).toEqual(["All Chats", "Family", "Work"]);
  expect([...(await groups.memberKeys(OWNER, family))]).toEqual([
    canonicalChatKey(chatRef(1)),
  ]);
  expect(await groups.setIncluded(OWNER, family, chatRef(1), false)).toBe(
    "changed",
  );
  expect((await groups.memberKeys(OWNER, family)).size).toBe(0);
  expect(await groups.delete(OWNER, work)).toBe("deleted");
  expect(await groups.delete(OWNER, work)).toBe("not_found");
  expect(await groups.setIncluded(OWNER, work, chatRef(2), true)).toBe(
    "not_found",
  );
  expect((await groups.memberKeys(OWNER, work)).size).toBe(0);
});

test("a filter's members are read a page at a time, all of them", async () => {
  const db = await open();
  const groups = new LocalGroups(db);
  const filter = await groups.create(OWNER, "Large");
  const count = LOCAL_FILTER_MEMBER_PAGE * 2 + 1;
  for (let index = 0; index < count; index++)
    await groups.setIncluded(OWNER, filter, chatRef(index), true);
  const read = await groups.memberKeys(OWNER, filter);
  expect(read.size).toBe(count);
  expect(read.has(canonicalChatKey(chatRef(count - 1)))).toBe(true);
});
