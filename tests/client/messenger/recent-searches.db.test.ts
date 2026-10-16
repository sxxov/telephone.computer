import { afterEach, beforeEach, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { SQLiteRecentSearchPersistence } from "../../../packages/client/messenger/src/data/recent-search-persistence";
import { recentSearches } from "../../../packages/client/messenger/src/data/recent-searches";
import { openLocalDatabase } from "../../../packages/client/messenger/src/db/open";
import type { SqliteConnection } from "../../../packages/client/messenger/src/db/sqlite";
import { RECENT_SEARCHES_MAX } from "../../../packages/client/messenger/src/limits";
import { makeTempDir } from "../../support/tmp";
import { fileSqliteDriver } from "./sqlite-driver";

// The searches a person made stay on the phone (M13): in the local database,
// per scope, newest first, at most RECENT_SEARCHES_MAX each.

let directory: string;
let db: SqliteConnection;
let persistence: SQLiteRecentSearchPersistence;

beforeEach(async () => {
  directory = await makeTempDir("recent-searches-");
  db = await openLocalDatabase(fileSqliteDriver(directory));
  persistence = new SQLiteRecentSearchPersistence(db);
});

afterEach(async () => {
  await db.closeAsync();
  rmSync(directory, { recursive: true, force: true });
});

/** Lets the saves and reads the store started finish. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

test("searches are saved newest first, a repeat in another case moves to the front under the case just typed, and each scope has its own", async () => {
  await persistence.save("all", "clinic", 1, 10);
  await persistence.save("all", "satay", 2, 10);
  await persistence.save("chat-a", "dentist", 3, 10);
  await persistence.save("all", "CLINIC", 4, 10);
  expect(await persistence.load("all", 10)).toEqual(["CLINIC", "satay"]);
  expect(await persistence.load("chat-a", 10)).toEqual(["dentist"]);
  expect(await persistence.load("chat-b", 10)).toEqual([]);
  expect(await persistence.load("all", 1)).toEqual(["CLINIC"]);
});

test("a scope keeps only its newest searches", async () => {
  for (let index = 0; index < RECENT_SEARCHES_MAX + 5; index += 1)
    await persistence.save(
      "all",
      `search ${String(index)}`,
      index,
      RECENT_SEARCHES_MAX,
    );
  await persistence.save("chat-a", "other scope", 1, RECENT_SEARCHES_MAX);
  const kept = await persistence.load("all", 100);
  expect(kept).toHaveLength(RECENT_SEARCHES_MAX);
  expect(kept[0]).toBe(`search ${String(RECENT_SEARCHES_MAX + 4)}`);
  expect(kept.at(-1)).toBe("search 5");
  expect(await persistence.load("chat-a", 100)).toEqual(["other scope"]);
});

test("a search survives a restart: the store reads a scope's saved searches the first time it is asked, keeping the ones made meanwhile in front", async () => {
  await persistence.save("restart-all", "clinic", 1, 10);
  await persistence.save("restart-all", "satay", 2, 10);
  const failures: unknown[] = [];
  const heard: string[] = [];
  // A mounted screen reads its scope again whenever the store changes.
  const stop = recentSearches.subscribe(() => {
    heard.push("changed");
    recentSearches.get("restart-all");
  });
  // Asked before the database is attached: the session's own searches only.
  recentSearches.add("restart-all", "  Satay  ");
  expect(recentSearches.get("restart-all")).toEqual(["Satay"]);
  recentSearches.attach(persistence, (error: unknown) => failures.push(error));
  await settle();
  // The saved ones arrive behind the session's, with the repeat folded in.
  expect(recentSearches.get("restart-all")).toEqual(["Satay", "clinic"]);
  expect(heard.length).toBeGreaterThan(1);
  // A search made now is saved, case and all, and moves to the front of what was saved.
  recentSearches.add("restart-all", "CLINIC");
  recentSearches.add("restart-all", "   ");
  await settle();
  expect(await persistence.load("restart-all", 10)).toEqual([
    "CLINIC",
    "satay",
  ]);
  expect(recentSearches.get("restart-all")).toEqual(["CLINIC", "Satay"]);
  // A scope not asked before is read from the database when it is first asked.
  await persistence.save("restart-other", "dentist", 5, 10);
  expect(recentSearches.get("restart-other")).toEqual([]);
  await settle();
  expect(recentSearches.get("restart-other")).toEqual(["dentist"]);
  // A search too long to be a query is cut to the longest one.
  recentSearches.add("restart-long", "x".repeat(300));
  await settle();
  expect(recentSearches.get("restart-long")[0]).toHaveLength(256);
  expect(failures).toEqual([]);
  stop();
});

test("a database that cannot be read or written is reported, and the session's searches go on", async () => {
  const failures: unknown[] = [];
  const broken = {
    load: async () => {
      throw new Error("cannot read");
    },
    save: async () => {
      throw new Error("cannot write");
    },
  };
  recentSearches.attach(broken, (error: unknown) => failures.push(error));
  expect(recentSearches.get("broken-scope")).toEqual([]);
  recentSearches.add("broken-scope", "clinic");
  await settle();
  expect(recentSearches.get("broken-scope")).toEqual(["clinic"]);
  expect(failures.map((error) => (error as Error).message).sort()).toEqual([
    "cannot read",
    "cannot write",
  ]);
});
