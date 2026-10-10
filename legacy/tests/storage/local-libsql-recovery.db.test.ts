import { makeTempDir } from "../../../tests/support/tmp.js";
import { afterEach, expect, spyOn, test } from "bun:test";
import { rmSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

import { createClient, type Client, type Transaction } from "@libsql/client";

const clients: Client[] = [];
const directories: string[] = [];
const transactions: Transaction[] = [];
const require = createRequire(import.meta.url);

afterEach(() => {
  for (const transaction of transactions) transaction.close();
  for (const client of clients) client.close();
  for (const directory of directories)
    rmSync(directory, { recursive: true, force: true });
  clients.length = 0;
  directories.length = 0;
  transactions.length = 0;
});

async function temporaryDirectory(): Promise<string> {
  const directory = await makeTempDir("telephone-libsql-recovery-");
  directories.push(directory);
  return directory;
}

async function openClient(): Promise<Client> {
  const client = createClient({
    url: `file:${join(await temporaryDirectory(), "database.db")}`,
  });
  clients.push(client);
  return client;
}

async function startTransaction(
  client: wr<Client>,
  mode: "read" | "write" | "deferred" = "write",
): Promise<Transaction> {
  const transaction = await client.transaction(mode);
  transactions.push(transaction);
  return transaction;
}

async function initialize(client: wr<Client>): Promise<void> {
  await client.executeMultiple(`CREATE TABLE parent (id INTEGER PRIMARY KEY);
    CREATE TABLE child (
      id INTEGER PRIMARY KEY,
      parent_id INTEGER NOT NULL REFERENCES parent(id)
    );`);
  await client.execute("PRAGMA foreign_keys = ON");
  await client.execute("INSERT INTO parent (id) VALUES (1), (2)");
}

async function contendAndRecover(
  includeRead: boolean,
  moduleCreateClient: r<typeof createClient> = createClient,
): Promise<void> {
  const directory = await temporaryDirectory();
  const url = `file:${join(directory, "database.db")}`;
  const first = moduleCreateClient({ url });
  const second = moduleCreateClient({ url });
  clients.push(first, second);
  await initialize(first);

  const firstTransaction = await startTransaction(first);
  await firstTransaction.execute(
    "INSERT INTO child (id, parent_id) VALUES (1, 1)",
  );
  const failedStart = second.transaction("write");
  const pendingRead = includeRead
    ? second.execute("SELECT id FROM parent ORDER BY id")
    : undefined;
  await expect(failedStart).rejects.toMatchObject({ code: "SQLITE_BUSY" });
  if (pendingRead !== undefined)
    expect((await pendingRead).rows).toHaveLength(2);

  await firstTransaction.commit();
  const recovered = await startTransaction(second);
  await recovered.execute("INSERT INTO child (id, parent_id) VALUES (2, 2)");
  await recovered.commit();
  expect(
    (await second.execute("SELECT id FROM child ORDER BY id")).rows,
  ).toMatchObject([{ id: 1 }, { id: 2 }]);
  expect((await second.execute("PRAGMA foreign_key_check")).rows).toEqual([]);
  expect((await second.execute("PRAGMA foreign_keys")).rows).toMatchObject([
    { foreign_keys: 1 },
  ]);
}

test("recovers a file client after failed BEGIN without an intervening read", async () => {
  await contendAndRecover(false);
});

test("recovers a file client when a read is dispatched before BUSY is awaited", async () => {
  await contendAndRecover(true);
});

test("CommonJS export recovers the same failed file transaction start", async () => {
  const commonJs: typeof import("@libsql/client") = require("@libsql/client");
  await contendAndRecover(false, commonJs.createClient);
});

test("a detached read transaction survives another failed cached start", async () => {
  const url = `file:${join(await temporaryDirectory(), "database.db")}`;
  const first = createClient({ url });
  const second = createClient({ url });
  clients.push(first, second);
  await initialize(first);
  const detachedRead = await startTransaction(second, "read");
  expect(
    (await detachedRead.execute("SELECT id FROM parent ORDER BY id")).rows,
  ).toHaveLength(2);
  const firstWrite = await startTransaction(first);
  await firstWrite.execute("INSERT INTO child (id, parent_id) VALUES (3, 1)");
  await expect(second.transaction("write")).rejects.toMatchObject({
    code: "SQLITE_BUSY",
  });
  expect(
    (await detachedRead.execute("SELECT id FROM parent ORDER BY id")).rows,
  ).toHaveLength(2);
  await detachedRead.commit();
  await firstWrite.commit();
  const recovered = await startTransaction(second);
  await recovered.execute("INSERT INTO child (id, parent_id) VALUES (4, 2)");
  await recovered.commit();
  expect(
    (await second.execute("SELECT id FROM child ORDER BY id")).rows,
  ).toMatchObject([{ id: 3 }, { id: 4 }]);
  expect((await second.execute("PRAGMA foreign_key_check")).rows).toEqual([]);
});

test("closed clients reject transactions without reconnecting", async () => {
  const client = await openClient();
  client.close();
  await expect(client.transaction()).rejects.toMatchObject({
    code: "CLIENT_CLOSED",
  });
  expect(client.closed).toBe(true);
});

test("closing immediately after failed start prevents its recovery from reopening", async () => {
  const directory = await temporaryDirectory();
  const url = `file:${join(directory, "database.db")}`;
  const first = createClient({ url });
  const second = createClient({ url });
  clients.push(first, second);
  await initialize(first);
  const held = await startTransaction(first);
  const failedStart = second.transaction("write");
  second.close();
  await expect(failedStart).rejects.toMatchObject({ code: "SQLITE_BUSY" });
  expect(second.closed).toBe(true);
  await held.rollback();
  await expect(second.transaction()).rejects.toMatchObject({
    code: "CLIENT_CLOSED",
  });
});

test("close failure ends recovery with CLIENT_CLOSED and its cause", async () => {
  const directory = await temporaryDirectory();
  const url = `file:${join(directory, "database.db")}`;
  const first = createClient({ url });
  const second = createClient({ url });
  clients.push(first, second);
  await initialize(first);
  const held = await startTransaction(first);
  const cause = new Error("injected close failure");
  const close = spyOn(second, "close").mockImplementation(() => {
    throw cause;
  });
  try {
    await expect(second.transaction("write")).rejects.toMatchObject({
      code: "CLIENT_CLOSED",
      cause,
    });
    expect(second.closed).toBe(true);
    expect(close).toHaveBeenCalledTimes(1);
  } finally {
    close.mockRestore();
    await held.rollback();
  }
});

test("reconnect failure ends recovery with CLIENT_CLOSED and its cause", async () => {
  const directory = await temporaryDirectory();
  const url = `file:${join(directory, "database.db")}`;
  const first = createClient({ url });
  const second = createClient({ url });
  clients.push(first, second);
  await initialize(first);
  const held = await startTransaction(first);
  const cause = new Error("injected reconnect failure");
  const reconnect = spyOn(second, "reconnect").mockImplementationOnce(
    async () => {
      throw cause;
    },
  );
  try {
    await expect(second.transaction("write")).rejects.toMatchObject({
      code: "CLIENT_CLOSED",
      cause,
    });
    expect(second.closed).toBe(true);
    expect(reconnect).toHaveBeenCalledTimes(1);
  } finally {
    reconnect.mockRestore();
    await held.rollback();
  }
});

test("nested BEGIN SQLITE_ERROR does not recover or discard existing data", async () => {
  const client = await openClient();
  await initialize(client);
  await client.execute("BEGIN");
  const reconnect = spyOn(client, "reconnect");
  try {
    await expect(client.transaction("write")).rejects.toMatchObject({
      code: "SQLITE_ERROR",
    });
    expect(client.closed).toBe(false);
    expect((await client.execute("SELECT id FROM child")).rows).toMatchObject(
      [],
    );
    await client.execute("INSERT INTO child (id, parent_id) VALUES (5, 1)");
    await client.execute("COMMIT");
    expect(reconnect).not.toHaveBeenCalled();
  } finally {
    reconnect.mockRestore();
  }
  expect((await client.execute("SELECT id FROM child")).rows).toMatchObject([
    { id: 5 },
  ]);
});

test("in-memory clients preserve data after a nested BEGIN error", async () => {
  const client = createClient({ url: "file::memory:" });
  clients.push(client);
  await client.executeMultiple(`CREATE TABLE parent (id INTEGER PRIMARY KEY);
    CREATE TABLE child (id INTEGER PRIMARY KEY, parent_id INTEGER NOT NULL);
    INSERT INTO parent (id) VALUES (1), (2);
    INSERT INTO child (id, parent_id) VALUES (6, 2);`);
  await client.execute("BEGIN");
  await expect(client.transaction("write")).rejects.toMatchObject({
    code: "SQLITE_ERROR",
  });
  expect((await client.execute("SELECT id FROM child")).rows).toMatchObject([
    { id: 6 },
  ]);
  await client.execute("COMMIT");
  expect(client.closed).toBe(false);
});

test("private temporary-file clients preserve data after a nested BEGIN error", async () => {
  const client = createClient({ url: "file:" });
  clients.push(client);
  await client.executeMultiple(`CREATE TABLE parent (id INTEGER PRIMARY KEY);
    CREATE TABLE child (id INTEGER PRIMARY KEY, parent_id INTEGER NOT NULL);
    INSERT INTO parent (id) VALUES (1), (2);
    INSERT INTO child (id, parent_id) VALUES (7, 1);`);
  await client.execute("BEGIN");
  await expect(client.transaction("write")).rejects.toMatchObject({
    code: "SQLITE_ERROR",
  });
  expect((await client.execute("SELECT id FROM child")).rows).toMatchObject([
    { id: 7 },
  ]);
  await client.execute("COMMIT");
  expect(client.closed).toBe(false);
});
