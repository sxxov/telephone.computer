import { afterEach, beforeEach, expect, test } from "bun:test";
import { canonicalChatKey } from "@common/contracts/source";
import { rmSync } from "node:fs";
import { openLocalDatabase } from "../../../packages/client/messenger/src/db/open";
import type {
  SqliteConnection,
  SqliteDriver,
} from "../../../packages/client/messenger/src/db/sqlite";
import { SQLiteDraftPersistence } from "../../../packages/client/messenger/src/data/draft-persistence";
import { DraftStore } from "../../../packages/client/messenger/src/data/drafts";
import { makeTempDir } from "../../support/tmp";
import { fileSqliteDriver } from "./sqlite-driver";

type SqlValue = string | number | null;

let directory: string;
let storageFailure: Error | null = null;
let initializationFailure: Error | null = null;
let closes = 0;

// The device database with injectable write and open failures.
function failingDriver(): SqliteDriver {
  const files = fileSqliteDriver(directory);
  return {
    ...files,
    open: async (name: string) => {
      const db = await files.open(name);
      return {
        ...db,
        execAsync: async (source: string) => {
          if (initializationFailure !== null) throw initializationFailure;
          await db.execAsync(source);
        },
        runAsync: async (source: string, ...params: readonly SqlValue[]) => {
          if (storageFailure !== null) throw storageFailure;
          return db.runAsync(source, ...params);
        },
        closeAsync: async () => {
          closes += 1;
          await db.closeAsync();
        },
      } satisfies SqliteConnection;
    },
  };
}

async function openPersistence() {
  const db = await openLocalDatabase(failingDriver());
  return { db, persistence: new SQLiteDraftPersistence(db) };
}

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

beforeEach(async () => {
  directory = await makeTempDir("draft-persistence-");
  storageFailure = null;
  initializationFailure = null;
  closes = 0;
});
afterEach(() => rmSync(directory, { recursive: true, force: true }));

test("SQLite-backed drafts reopen from device rows and preserve one owner-chat draft across group views", async () => {
  const errors: unknown[] = [];
  const first = await openPersistence();
  const store = await DraftStore.open(first.persistence, (error: unknown) =>
    errors.push(error),
  );
  store.selectGroup("owner-a", chat, "group-a");
  store.setText("owner-a", chat, "A draft with ' quotes");
  store.setReply("owner-a", chat, { chat, messageId: "message-a" });
  const snapshot = store.read("owner-a", chat);
  await store.drain();
  await first.db.closeAsync();
  const second = await openPersistence();
  const reopened = second.persistence;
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
  await second.db.closeAsync();
  expect(closes).toBe(2);
});

test("SQLite-backed sends persist the cleared composer while submissions stay memory-only", async () => {
  const errors: unknown[] = [];
  const { db, persistence } = await openPersistence();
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
  await db.closeAsync();
});

test("SQLite storage failures notify the caller and later writes still persist", async () => {
  const errors: unknown[] = [];
  const { db, persistence } = await openPersistence();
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
  await db.closeAsync();
});

test("SQLite initialization failure closes its handle and rejects instead of opening a memory-only store", async () => {
  const failure = new Error("Synthetic SQLite initialization failure");
  initializationFailure = failure;
  await expect(openPersistence()).rejects.toBe(failure);
  expect(closes).toBe(1);
});
