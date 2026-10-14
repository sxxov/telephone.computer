import { afterEach, beforeEach, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { openLocalDatabase } from "../../../packages/client/messenger/src/db/open";
import type { SqliteConnection } from "../../../packages/client/messenger/src/db/sqlite";
import { ChangeCursors } from "../../../packages/client/messenger/src/features/change-feed/cursors";
import { ChangeFeed } from "../../../packages/client/messenger/src/features/change-feed/feed";
import { makeTempDir } from "../../support/tmp";
import { ORIGIN, scriptedClient, type Sent } from "./api.support";
import { fileSqliteDriver } from "./sqlite-driver";

let directory: string;
let opened: SqliteConnection[];

beforeEach(async () => {
  directory = await makeTempDir("change-feed-");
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

test("the local database keeps one cursor per API origin and account", async () => {
  const db = await open();
  const cursors = new ChangeCursors(async () => db);
  const a = { origin: ORIGIN, ownerId: "user-a" };
  const b = { origin: ORIGIN, ownerId: "user-b" };
  const elsewhere = { origin: "https://other.example.test", ownerId: "user-a" };
  expect(await cursors.read(a)).toBeNull();
  await cursors.write(a, "5");
  await cursors.write(b, "9");
  await cursors.write(elsewhere, "7");
  await cursors.write(a, "6");
  await close(db);

  const reopened = await open();
  const after = new ChangeCursors(async () => reopened);
  expect([
    await after.read(a),
    await after.read(b),
    await after.read(elsewhere),
  ]).toEqual(["6", "9", "7"]);
});

test("after a restart the reader reads on from the cursor it kept", async () => {
  const server = scriptedClient((url: URL) =>
    url.searchParams.has("after")
      ? Response.json({ kind: "changes", items: [], cursor: "21", more: false })
      : Response.json({ kind: "reset", cursor: "20" }),
  );
  const scope = { origin: ORIGIN, ownerId: "user-a" };
  const read = async (db: SqliteConnection) =>
    new ChangeFeed({
      client: server.client,
      cursors: new ChangeCursors(async () => db),
      scope,
      pageTimeoutMs: 5_000,
      apply: async () => "applied",
    }).read();

  const first = await open();
  await read(first);
  await close(first);
  const second = await open();
  await read(second);

  expect(
    server.sent.map((sent: r<Sent>) =>
      new URL(sent.url).searchParams.get("after"),
    ),
  ).toEqual([null, "20"]);
  expect(await new ChangeCursors(async () => second).read(scope)).toBe("21");
});
