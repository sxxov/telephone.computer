import { expect, test } from "bun:test";

import { canonicalChatKey } from "@common/contracts/source";
import {
  DraftStore,
  type ComposerDraft,
} from "../../../packages/client/messenger/src/data/drafts.js";

const chat = {
  network: "whatsapp" as const,
  accountId: "account-a",
  conversationId: "chat-a",
};

test("one owner-chat draft survives group switches and rejects late refinement", () => {
  const drafts = new DraftStore();
  expect(drafts.beginRefinement("owner-a", chat)).toBeNull();
  drafts.selectGroup("owner-a", chat, "group-a");
  drafts.setText("owner-a", chat, "I can make it");
  const staleText = drafts.beginRefinement("owner-a", chat);
  if (staleText === null) throw new Error("Refinement ticket missing");
  drafts.setText("owner-a", chat, "I can make it tomorrow");
  expect(drafts.applyRefinement(staleText, "Outdated model text")).toBeNull();

  const staleGroup = drafts.beginRefinement("owner-a", chat);
  if (staleGroup === null) throw new Error("Refinement ticket missing");
  drafts.selectGroup("owner-a", chat, "group-b");
  drafts.selectGroup("owner-a", chat, "group-a");
  expect(drafts.applyRefinement(staleGroup, "Outdated group text")).toBeNull();
  expect(drafts.read("owner-a", chat).text).toBe("I can make it tomorrow");

  const current = drafts.beginRefinement("owner-a", chat);
  if (current === null) throw new Error("Current refinement ticket missing");
  expect(drafts.applyRefinement(current, "Revised answer")?.text).toBe(
    "Revised answer",
  );
  expect(drafts.read("owner-b", chat).text).toBe("");
  expect(
    drafts.read("owner-a", { ...chat, conversationId: "chat-b" }).text,
  ).toBe("");
});

test("suggestion acceptance rejects typing and an A-to-B-to-A view switch", () => {
  const drafts = new DraftStore();
  expect(drafts.beginSuggestion("owner-a", chat)).toBeNull();
  drafts.selectGroup("owner-a", chat, "group-a");

  const staleTyping = drafts.beginSuggestion("owner-a", chat);
  if (staleTyping === null) throw new Error("Suggestion ticket missing");
  drafts.setText("owner-a", chat, "User kept typing");
  expect(drafts.applySuggestion(staleTyping, "Late suggestion")).toBeNull();

  const staleView = drafts.beginSuggestion("owner-a", chat);
  if (staleView === null) throw new Error("Suggestion ticket missing");
  drafts.selectGroup("owner-a", chat, "group-b");
  drafts.selectGroup("owner-a", chat, "group-a");
  expect(drafts.applySuggestion(staleView, "Late group suggestion")).toBeNull();

  const current = drafts.beginSuggestion("owner-a", chat);
  if (current === null) throw new Error("Current suggestion ticket missing");
  expect(drafts.applySuggestion(current, "Accepted suggestion")?.text).toBe(
    "Accepted suggestion",
  );
  expect(drafts.read("owner-a", chat).revision).toBe(2);
});

test("persisted owner-chat drafts restore text, group revisions and the waiting send, but not the reply target", async () => {
  const rows = new Map<string, string>();
  const persistence = {
    async load() {
      return [...rows].map(([key, body]: readonly [string, string]) => ({
        key,
        body,
      }));
    },
    async save(key: string, draft: r<ComposerDraft>) {
      rows.set(key, JSON.stringify(draft));
    },
    async remove(key: string) {
      rows.delete(key);
    },
  };
  const errors: unknown[] = [];
  const store = await DraftStore.open(persistence, (error: unknown) =>
    errors.push(error),
  );
  store.selectGroup("owner-a", chat, "group-a");
  store.setText("owner-a", chat, "Private draft");
  store.setReply("owner-a", chat, { chat, messageId: "message-a" });
  expect(store.read("owner-a", chat).text).toBe("Private draft");
  // The command is written before the send may reach the runtime.
  const command = await store.beginSend("owner-a", chat, "command-a");
  if (command === null) throw new Error("Send command missing");
  expect(command.commandId).toBe("command-a");
  const snapshot = store.read("owner-a", chat);
  const restored = await DraftStore.open(persistence, (error: unknown) =>
    errors.push(error),
  );
  // The reply strip belongs to the session that chose it; the waiting send keeps its own reply.
  expect(snapshot.replyTo).toEqual({ chat, messageId: "message-a" });
  const { replyTo: _strip, ...withoutStrip } = snapshot;
  expect(restored.read("owner-a", chat)).toEqual(withoutStrip);
  expect(restored.read("owner-a", chat).send).toEqual(command);
  expect(restored.read("owner-a", chat).send?.replyTo).toEqual(command.replyTo);
  expect(restored.canSend("owner-a", chat)).toBe(false);
  expect(restored.read("owner-b", chat).text).toBe("");
  expect(
    restored.read("owner-a", { ...chat, conversationId: "chat-b" }).text,
  ).toBe("");
  restored.selectGroup("owner-a", chat, "group-b");
  expect(restored.read("owner-a", chat).text).toBe("Private draft");
  expect(errors).toEqual([]);
});

/** An in-memory stand-in for the database's draft rows, which a second store opens as the next process. */
function rowsOf(rows: Map<string, string>) {
  return {
    async load() {
      return [...rows].map(([key, body]: readonly [string, string]) => ({
        key,
        body,
      }));
    },
    async save(key: string, draft: r<ComposerDraft>) {
      rows.set(key, JSON.stringify(draft));
    },
    async remove(key: string) {
      rows.delete(key);
    },
  };
}

test("a restored draft keeps its text and has no reply target, and a settled waiting send still clears it", async () => {
  const rows = new Map<string, string>();
  const failures: unknown[] = [];
  const onError = (error: unknown) => failures.push(error);
  const first = await DraftStore.open(rowsOf(rows), onError);
  const other = { ...chat, conversationId: "chat-b" };
  const reply = { chat, messageId: "message-a" };
  first.setText("owner-a", chat, "Half-typed answer");
  first.setReply("owner-a", chat, reply);
  first.setText("owner-a", other, "Waiting to send");
  first.setReply("owner-a", other, { chat: other, messageId: "message-b" });
  const command = await first.beginSend("owner-a", other, "command-b");
  if (command === null) throw new Error("Send command missing");
  await first.drain();
  expect(first.read("owner-a", chat).replyTo).toEqual(reply);

  // The app restarts: a new store reads the rows the first one wrote.
  const restarted = await DraftStore.open(rowsOf(rows), onError);
  expect(restarted.read("owner-a", chat)).toMatchObject({
    text: "Half-typed answer",
  });
  expect(restarted.read("owner-a", chat).replyTo).toBeUndefined();
  expect(restarted.read("owner-a", other).replyTo).toBeUndefined();
  expect(
    restarted.waiting().map((entry) => entry.draft.send?.commandId),
  ).toEqual(["command-b"]);
  // A reply chosen in this session shows, and the next restart drops it again.
  restarted.setReply("owner-a", chat, reply);
  expect(restarted.read("owner-a", chat).replyTo).toEqual(reply);
  await restarted.drain();
  const again = await DraftStore.open(rowsOf(rows), onError);
  expect(again.read("owner-a", chat).replyTo).toBeUndefined();

  // The restored draft's revision is unchanged, so its send's settling still clears the text.
  restarted.settleSend("owner-a", other, "command-b", {
    kind: "saved",
    status: "source_confirmed",
    dispatchStarted: true,
  });
  expect(restarted.read("owner-a", other).text).toBe("");
  expect(failures).toEqual([]);
});

test("draft writes serialize per key, allow another chat to progress and recover after storage failure", async () => {
  const first = Promise.withResolvers<void>();
  const started = Promise.withResolvers<void>();
  const other = Promise.withResolvers<void>();
  const second = Promise.withResolvers<void>();
  const failed = Promise.withResolvers<void>();
  const writes: string[] = [];
  const failure = new Error("Synthetic storage failure");
  const errors: unknown[] = [];
  const persistence = {
    async load() {
      return [];
    },
    async save(key: string, draft: r<ComposerDraft>) {
      writes.push(draft.text);
      if (key === JSON.stringify(["owner-a", canonicalChatKey(chat)])) {
        if (draft.text === "First") {
          started.resolve();
          await first.promise;
        } else second.resolve();
      } else other.resolve();
    },
    async remove(_key: string) {},
  };
  const store = await DraftStore.open(persistence, (error: unknown) => {
    errors.push(error);
    failed.resolve();
  });
  store.setText("owner-a", chat, "First");
  store.setText("owner-a", chat, "Second");
  store.setText("owner-a", { ...chat, conversationId: "chat-b" }, "Other chat");
  await started.promise;
  await other.promise;
  expect(writes).toEqual(["First", "Other chat"]);
  expect(store.read("owner-a", chat).text).toBe("Second");
  first.reject(failure);
  await failed.promise;
  await second.promise;
  expect(writes).toEqual(["First", "Other chat", "Second"]);
  expect(errors).toEqual([failure]);
});

test("draft hydration skips invalid rows and reports unexpected load failures without a memory fallback", async () => {
  const key = JSON.stringify(["owner-a", canonicalChatKey(chat)]);
  const body = {
    text: "Restored",
    revision: 3,
    viewRevision: 2,
    activeGroupId: "group-a",
  };
  const errors: unknown[] = [];
  const persistence = {
    async load() {
      return [
        { key, body: "{" },
        { key: 12, body: JSON.stringify(body) },
        { key: "not-a-key", body: JSON.stringify(body) },
        { key, body: JSON.stringify({ ...body, revision: -1 }) },
        { key, body: JSON.stringify({ ...body, unexpected: true }) },
        {
          key,
          body: JSON.stringify({
            ...body,
            replyTo: {
              chat: { ...chat, conversationId: "other" },
              messageId: "message-a",
            },
          }),
        },
        {
          key,
          body: JSON.stringify({
            ...body,
            send: {
              commandId: "command-a",
              text: "Restored",
              replyTo: {
                chat: { ...chat, conversationId: "other" },
                messageId: "message-a",
              },
              draftRevision: 3,
              viewRevision: 2,
              activeGroupId: "group-a",
            },
          }),
        },
        {
          key,
          body: JSON.stringify({
            ...body,
            send: {
              commandId: "",
              text: "Restored",
              draftRevision: 3,
              viewRevision: 2,
              activeGroupId: "group-a",
            },
          }),
        },
        { key, body: JSON.stringify(body) },
      ];
    },
    async save(_key: string, _draft: r<ComposerDraft>) {},
    async remove(_key: string) {},
  };
  const store = await DraftStore.open(persistence, (error: unknown) =>
    errors.push(error),
  );
  expect(store.read("owner-a", chat)).toEqual(body);
  expect(errors).toEqual([]);
  const failure = new Error("Synthetic load failure");
  await expect(
    DraftStore.open(
      {
        ...persistence,
        async load() {
          throw failure;
        },
      },
      (error: unknown) => errors.push(error),
    ),
  ).rejects.toBe(failure);
  expect(errors).toEqual([failure]);
});

test("typing a long text key by key leaves exactly that text in the draft and as the last row written, however slowly the rows are written", async () => {
  const typed =
    "Okay, I will bring the lychee deck to the client meeting and we can go through the numbers together before the call at three";
  const writes: string[] = [];
  const persistence = {
    async load() {
      return [];
    },
    async save(_key: string, draft: r<ComposerDraft>) {
      // A write that takes longer the earlier the text: a slow disk must not let an older text land after a newer one.
      await Bun.sleep(Math.max(0, 6 - draft.text.length / 20));
      writes.push(draft.text);
    },
    async remove() {},
  };
  const drafts = await DraftStore.open(persistence, () => undefined);
  for (let at = 1; at <= typed.length; at += 1)
    drafts.setText("owner-a", chat, typed.slice(0, at));
  // The draft read at any moment is the latest text typed; no write races it.
  expect(drafts.read("owner-a", chat).text).toBe(typed);
  await drafts.drain();
  expect(drafts.read("owner-a", chat).text).toBe(typed);
  expect(writes.at(-1)).toBe(typed);
  // The rows are written in the order the text was typed: each one a longer prefix of the next.
  for (let at = 1; at < writes.length; at += 1)
    expect(writes[at]!.startsWith(writes[at - 1]!)).toBe(true);
  expect(writes).toHaveLength(typed.length);
  expect(drafts.read("owner-a", chat).revision).toBe(typed.length);
});

test("a text set from the field that is a whole new text (a paste, a field that echoed an older value) replaces the draft, never joins it", () => {
  const drafts = new DraftStore();
  drafts.setText("owner-a", chat, "Okay, I will bring the deck");
  drafts.setText(
    "owner-a",
    chat,
    "Okay, I will bring the deck and the numbers",
  );
  drafts.setText("owner-a", chat, "Okay, I will bring the deck");
  expect(drafts.read("owner-a", chat).text).toBe("Okay, I will bring the deck");
});
