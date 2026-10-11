import { afterEach, beforeEach, expect, mock, test } from "bun:test";
import { Database } from "bun:sqlite";
import { canonicalChatKey } from "@common/contracts/source";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

let database: Database;
let storageFailure: Error | null = null;
let initializationFailure: Error | null = null;
let closes = 0;

const sqliteModule = realpathSync(
  Bun.resolveSync(
    "expo-sqlite",
    fileURLToPath(
      new URL(
        "../../../packages/client/messenger/src/data/draft-persistence.ts",
        import.meta.url,
      ),
    ),
  ),
);
await mock.module(sqliteModule, () => ({
  async openDatabaseAsync(name: string) {
    expect(name).toBe("telephone-local.db");
    return {
      async execAsync(source: string) {
        if (initializationFailure !== null) throw initializationFailure;
        database.exec(source);
      },
      async getAllAsync(source: string) {
        return database
          .query<{ key: unknown; body: unknown }, []>(source)
          .all();
      },
      async runAsync(source: string, ...params: readonly string[]) {
        if (storageFailure !== null) throw storageFailure;
        return database.run(source, [...params]);
      },
      async closeAsync() {
        closes += 1;
      },
    };
  },
}));
const { SQLiteDraftPersistence } =
  await import("../../../packages/client/messenger/src/data/draft-persistence.js");
const { DraftStore } =
  await import("../../../packages/client/messenger/src/data/drafts.js");

const chat = {
  network: "whatsapp" as const,
  accountId: "account-a",
  conversationId: "chat-a",
};
const connection = {
  version: 1 as const,
  network: "whatsapp" as const,
  connectionId: "connection-a",
  generation: "generation-a",
};

beforeEach(() => {
  database = new Database(":memory:");
  storageFailure = null;
  initializationFailure = null;
  closes = 0;
});
afterEach(() => database.close());

test("SQLite-backed drafts reopen from device rows and preserve one owner-chat draft across group views", async () => {
  const errors: unknown[] = [];
  const persistence = await SQLiteDraftPersistence.open();
  const store = await DraftStore.open(persistence, (error: unknown) =>
    errors.push(error),
  );
  store.selectGroup("owner-a", chat, "group-a");
  store.setText("owner-a", chat, "A draft with ' quotes");
  store.setReply("owner-a", chat, { chat, messageId: "message-a" });
  const snapshot = store.read("owner-a", chat);
  await store.drain();
  await persistence.close();
  const reopened = await SQLiteDraftPersistence.open();
  const restored = await DraftStore.open(reopened, (error: unknown) =>
    errors.push(error),
  );
  expect(restored.read("owner-a", chat)).toEqual(snapshot);
  restored.selectGroup("owner-a", chat, "group-b");
  expect(restored.read("owner-a", chat).text).toBe(snapshot.text);
  expect(restored.read("owner-b", chat).text).toBe("");
  expect(
    restored.read("owner-a", { ...chat, conversationId: "other" }).text,
  ).toBe("");
  await restored.drain();
  const key = JSON.stringify(["owner-a", canonicalChatKey(chat)]);
  await reopened.remove(key);
  expect(await reopened.load()).toEqual([]);
  expect(errors).toEqual([]);
  await reopened.close();
  expect(closes).toBe(2);
});

test("SQLite-backed sends persist the cleared composer while submissions stay memory-only", async () => {
  const errors: unknown[] = [];
  const persistence = await SQLiteDraftPersistence.open();
  const store = await DraftStore.open(persistence, (error: unknown) =>
    errors.push(error),
  );
  store.selectGroup("owner-a", chat, "group-a");
  store.setText("owner-a", chat, "Draft to send");
  store.setReply("owner-a", chat, { chat, messageId: "message-a" });
  const ticket = store.beginSend("owner-a", connection, chat, "command-a");
  if (ticket === null) throw new Error("Send ticket missing");
  store.finishSend(ticket, {
    version: 1,
    connectionId: connection.connectionId,
    generation: connection.generation,
    chat,
    kind: "saved",
    record: {
      commandId: "command-a",
      sourceTransactionId: "transaction-a",
      eventId: "event-a",
      sequence: "1",
      submittedAt: "2026-10-11T00:00:00.000Z",
      dispatchStarted: true,
      status: "source_confirmed",
      display: { kind: "provisional", text: "Draft to send" },
    },
  });
  await store.drain();
  const restored = await DraftStore.open(persistence, (error: unknown) =>
    errors.push(error),
  );
  expect(restored.read("owner-a", chat)).toEqual({
    text: "",
    revision: 3,
    activeGroupId: "group-a",
    viewRevision: 1,
  });
  expect(restored.readSubmission("owner-a", chat)).toBeNull();
  expect(errors).toEqual([]);
  await persistence.close();
});

test("SQLite storage failures notify the caller and later writes still persist", async () => {
  const errors: unknown[] = [];
  const persistence = await SQLiteDraftPersistence.open();
  const store = await DraftStore.open(persistence, (error: unknown) =>
    errors.push(error),
  );
  const failure = new Error("Synthetic SQLite write failure");
  storageFailure = failure;
  store.setText("owner-a", chat, "Not saved yet");
  await store.drain();
  expect(errors).toEqual([failure]);
  expect(store.read("owner-a", chat).text).toBe("Not saved yet");
  storageFailure = null;
  store.setText("owner-a", chat, "Saved now");
  await store.drain();
  const restored = await DraftStore.open(persistence, (error: unknown) =>
    errors.push(error),
  );
  expect(restored.read("owner-a", chat).text).toBe("Saved now");
  await persistence.close();
});

test("SQLite initialization failure closes its handle and rejects instead of opening a memory-only store", async () => {
  const failure = new Error("Synthetic SQLite initialization failure");
  initializationFailure = failure;
  await expect(SQLiteDraftPersistence.open()).rejects.toBe(failure);
  expect(closes).toBe(1);
});
