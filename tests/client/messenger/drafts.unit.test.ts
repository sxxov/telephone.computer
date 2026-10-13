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

test("persisted owner-chat drafts restore text, reply, group revisions and the waiting send", async () => {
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
  expect(restored.read("owner-a", chat)).toEqual(snapshot);
  expect(restored.read("owner-a", chat).send).toEqual(command);
  expect(restored.canSend("owner-a", chat)).toBe(false);
  expect(restored.read("owner-b", chat).text).toBe("");
  expect(
    restored.read("owner-a", { ...chat, conversationId: "chat-b" }).text,
  ).toBe("");
  restored.selectGroup("owner-a", chat, "group-b");
  expect(restored.read("owner-a", chat).text).toBe("Private draft");
  expect(errors).toEqual([]);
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
