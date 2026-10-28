import { afterEach, beforeEach, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { LastKnownStore } from "../../../packages/client/messenger/src/data/last-known";
import { SQLiteLastKnownPersistence } from "../../../packages/client/messenger/src/data/last-known-persistence";
import { openLocalDatabase } from "../../../packages/client/messenger/src/db/open";
import type { SqliteConnection } from "../../../packages/client/messenger/src/db/sqlite";
import { makeTempDir } from "../../support/tmp";
import { fileSqliteDriver } from "./sqlite-driver";

// What the phone last knew of the server's content-free answers (C146, X1): kept as they land, put back into the query
// cache as stale data at the next start, removed with the person, and never more than the allowlist.

let directory: string;
let db: SqliteConnection;

beforeEach(async () => {
  directory = await makeTempDir("last-known-");
  db = await openLocalDatabase(fileSqliteDriver(directory));
});

afterEach(async () => {
  await db.closeAsync();
  rmSync(directory, { recursive: true, force: true });
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 30));

type QueryCacheHost = Parameters<LastKnownStore["follow"]>[0];
type Event = Parameters<
  Parameters<ReturnType<QueryCacheHost["getQueryCache"]>["subscribe"]>[0]
>[0];

/** A query cache that records what is put in it and lets a test say what a read answered. */
function fakeCache() {
  const restored: { key: readonly unknown[]; data: unknown; at: number }[] = [];
  const listeners: ((event: Event) => void)[] = [];
  const host: QueryCacheHost = {
    setQueryData: (key, data, options) => {
      restored.push({ key, data, at: options.updatedAt });
    },
    getQueryCache: () => ({
      subscribe: (listener) => {
        listeners.push(listener);
        return () => undefined;
      },
    }),
  };
  const answer = (key: readonly unknown[], data: unknown) => {
    for (const listener of listeners)
      listener({
        type: "updated",
        action: { type: "success" },
        query: { queryKey: key, state: { data } },
      });
  };
  return { host, restored, answer };
}

async function start(version = "1.0+1") {
  const store = new LastKnownStore();
  await store.open(new SQLiteLastKnownPersistence(db), version, (error) => {
    throw error;
  });
  const cache = fakeCache();
  store.restore(cache.host);
  store.follow(cache.host);
  return { store, ...cache };
}

const ME = {
  kind: "signed_in",
  userId: "u1",
  email: "a@x.test",
  name: "Aisha",
  providers: ["google"],
};
const SPACES = {
  pages: [
    { items: [{ groupId: "g1", name: "Team", role: "owner" }], next: null },
  ],
  pageParams: [null],
};
const SELECTION = {
  kind: "selection",
  mode: "explicit",
  accessEpoch: 3,
  keys: new Set(["c1", "c2"]),
  complete: true,
};

test("the account, the Spaces, a selection and a memory count are kept as they land and come back stale after a restart", async () => {
  const first = await start();
  first.answer(["account", "me"], ME);
  first.answer(["groups", "u1", "list"], SPACES);
  first.answer(["groups", "u1", "space-chats", "g1"], SELECTION);
  first.answer(["memories", "u1", "count", "chat-1"], {
    count: 4,
    more: false,
  });
  first.answer(["groups", "u1", "usage", "g1"], { kind: "usage", seats: 1 });
  first.answer(["groups", "u1", "subscriptions"], [{ plan: "team" }]);
  await settle();
  // A restart: a new store over the same file, and a cache that has nothing yet.
  const second = await start();
  expect(second.restored).toHaveLength(6);
  for (const one of second.restored) expect(one.at).toBe(0);
  const byKey = new Map(
    second.restored.map((one) => [JSON.stringify(one.key), one.data]),
  );
  expect(byKey.get(JSON.stringify(["account", "me"]))).toEqual(ME);
  expect(byKey.get(JSON.stringify(["groups", "u1", "list"]))).toEqual(SPACES);
  // A selection's chat keys come back as the Set they were.
  expect(
    byKey.get(JSON.stringify(["groups", "u1", "space-chats", "g1"])),
  ).toEqual(SELECTION);
  expect(byKey.get(JSON.stringify(["groups", "u1", "usage", "g1"]))).toEqual({
    kind: "usage",
    seats: 1,
  });
  // The plan row names its plan and renewal from the account's subscriptions on the first frame.
  expect(byKey.get(JSON.stringify(["groups", "u1", "subscriptions"]))).toEqual([
    { plan: "team" },
  ]);
  expect(
    byKey.get(JSON.stringify(["memories", "u1", "count", "chat-1"])),
  ).toEqual({ count: 4, more: false });
});

test("only the allowlist is kept: no message, memory text, member or device ever reaches the table", async () => {
  const first = await start();
  first.answer(["account", "me"], ME);
  for (const key of [
    ["memories", "u1", "search", "free text"],
    ["groups", "u1", "members", "g1"],
    ["account", "devices", "u1"],
    ["chats", "timeline", "c1"],
    ["memories", "u1", "sources", "chat-1", "m1"],
  ])
    first.answer(key, { text: "private words" });
  await settle();
  const kept = await db.getAllAsync<{ entry: string; value: string }>(
    "SELECT entry, value FROM last_known",
  );
  expect(kept.map((row) => row.entry)).toEqual(['q:["account","me"]']);
  expect(kept.map((row) => row.value).join("")).not.toContain("private words");
});

test("signing out removes the person's answers and keeps none of the signed-out answer; another person removes the last one's", async () => {
  const first = await start();
  first.answer(["account", "me"], ME);
  first.answer(["groups", "u1", "list"], SPACES);
  first.store.setRows("settings.devices", 3);
  await settle();
  first.answer(["account", "me"], { kind: "signed_out" });
  await settle();
  const out = await start();
  expect(out.restored).toEqual([]);
  // The count of rows a group had says nothing about a person.
  expect(out.store.rows("settings.devices", 1)).toBe(3);
  out.answer(["account", "me"], ME);
  out.answer(["groups", "u1", "list"], SPACES);
  await settle();
  const other = await start();
  other.answer(["account", "me"], { ...ME, userId: "u2" });
  await settle();
  const after = await start();
  expect(after.restored.map((one) => JSON.stringify(one.key))).toEqual([
    '["account","me"]',
  ]);
});

test("a launch with no kept account keeps the counts it wrote before the account answered, so the next launch has them (All and the Spaces in the first frame)", async () => {
  const first = await start();
  // The chat list's read lands before the account's, as on a first launch.
  first.store.setTally("chats.unread.all", { count: 15, more: false });
  first.answer(["account", "me"], ME);
  await settle();
  const next = await start();
  expect(next.store.tally("chats.unread.all")).toEqual({
    count: 15,
    more: false,
  });
  // Another person arriving still removes what the last one's launch kept.
  next.answer(["account", "me"], { ...ME, userId: "u2" });
  expect(next.store.tally("chats.unread.all")).toBeNull();
});

test("the same person answering again keeps everything; entries another build wrote are dropped", async () => {
  const first = await start();
  first.answer(["account", "me"], ME);
  first.answer(["groups", "u1", "list"], SPACES);
  await settle();
  const again = await start();
  again.answer(["account", "me"], { ...ME, name: "Aisha R" });
  await settle();
  const third = await start();
  expect(third.restored).toHaveLength(2);
  expect(
    third.restored.find((one) => one.key[0] === "account")?.data,
  ).toMatchObject({ name: "Aisha R" });
  const newer = await start("2.0+1");
  expect(newer.restored).toEqual([]);
});

test("a group's row count is kept up to a screen of rows and falls back when it never answered", async () => {
  const first = await start();
  expect(first.store.rows("settings.spaces", 1)).toBe(1);
  first.store.setRows("settings.spaces", 3);
  first.store.setRows("space.members.g1", 40);
  await settle();
  const second = await start();
  expect(second.store.rows("settings.spaces", 1)).toBe(3);
  expect(second.store.rows("space.members.g1", 1)).toBe(8);
});

test("a group that answered with none is a count of 0, not the unknown of a group that never answered", async () => {
  const first = await start();
  expect(first.store.rows("settings.devices", "unknown")).toBe("unknown");
  first.store.setRows("settings.devices", 0);
  await settle();
  const second = await start();
  expect(second.store.rows("settings.devices", "unknown")).toBe(0);
});

test("a list's count is kept with its more-behind mark, so a subtitle draws whole before the read answers", async () => {
  const first = await start();
  expect(first.store.tally("space.g1")).toBeNull();
  first.store.setTally("space.g1", { count: 4, more: false });
  first.store.setTally("space.g2", { count: 50, more: true });
  await settle();
  const second = await start();
  expect(second.store.tally("space.g1")).toEqual({ count: 4, more: false });
  expect(second.store.tally("space.g2")).toEqual({ count: 50, more: true });
  expect(second.store.tally("space.none")).toBeNull();
  // A sign-out removes them with the person's answers.
  second.answer(["account", "me"], ME);
  second.answer(["account", "me"], { kind: "signed_out" });
  await settle();
  expect((await start()).store.tally("space.g1")).toBeNull();
});
