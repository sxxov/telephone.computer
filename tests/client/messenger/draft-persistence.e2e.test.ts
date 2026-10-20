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
import { Outbox } from "../../../packages/client/messenger/src/features/composer/outbox";
import { createNativeBridge } from "../../../packages/client/messenger/src/native/bridge";
import { makeTempDir } from "../../support/tmp";
import {
  chat as sendChat,
  commandIds,
  connection as sendConnection,
  FakeSendRuntime,
  owner,
} from "./send.support";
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
  // The reply strip lasts one session: the text and group view come back, the reply target does not.
  expect(snapshot.replyTo).toEqual({ chat, messageId: "message-a" });
  const { replyTo: _strip, ...withoutStrip } = snapshot;
  expect(restored.read("owner-a", chat)).toEqual(withoutStrip);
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

test("a draft and its waiting send survive an app restart and the send resumes under its command id", async () => {
  const errors: unknown[] = [];
  const runtime = new FakeSendRuntime();
  runtime.online = false;
  const first = await openPersistence();
  const store = await DraftStore.open(first.persistence, (error: unknown) =>
    errors.push(error),
  );
  const ids = commandIds();
  const outbox = new Outbox(
    store,
    createNativeBridge(runtime.native),
    ids.next,
    (error: unknown) => errors.push(error),
  );
  store.selectGroup(owner, sendChat, "group-a");
  store.setText(owner, sendChat, "Draft to send");
  store.setText(owner, chat, "Another chat's draft");
  await outbox.send(owner, sendChat, sendConnection);
  expect(outbox.note(owner, sendChat)).toBe("unavailable");
  await store.drain();
  await first.db.closeAsync();

  // The app restarts: the database reopens and a new outbox starts.
  runtime.online = true;
  const second = await openPersistence();
  const restored = await DraftStore.open(second.persistence, (error: unknown) =>
    errors.push(error),
  );
  expect(restored.read(owner, chat).text).toBe("Another chat's draft");
  expect(restored.read(owner, sendChat)).toMatchObject({
    text: "Draft to send",
    activeGroupId: "group-a",
    send: { commandId: "command-1", text: "Draft to send" },
  });
  const resumed = new Outbox(
    restored,
    createNativeBridge(runtime.native),
    () => "never-drawn",
    (error: unknown) => errors.push(error),
  );
  await resumed.flush([sendConnection]);
  expect(runtime.sentIds()).toEqual(["command-1", "command-1"]);
  expect(restored.read(owner, sendChat)).toMatchObject({
    text: "",
    revision: 2,
    send: { commandId: "command-1", outcome: { status: "source_confirmed" } },
  });
  await restored.drain();
  await second.db.closeAsync();

  const third = await openPersistence();
  const settled = await DraftStore.open(third.persistence, (error: unknown) =>
    errors.push(error),
  );
  expect(settled.read(owner, sendChat)).toEqual(restored.read(owner, sendChat));
  expect(settled.waiting()).toEqual([]);
  expect(errors).toEqual([]);
  await third.db.closeAsync();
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
