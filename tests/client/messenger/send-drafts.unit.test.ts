import { expect, test } from "bun:test";

import type {
  CanonicalChatRef,
  SourceMessageRef,
} from "@common/contracts/source";
import {
  DraftStore,
  type ComposerDraft,
  type SendOutcome,
} from "../../../packages/client/messenger/src/data/drafts.js";

const owner = "owner-a";
const chat = {
  network: "whatsapp",
  accountId: "account-a",
  conversationId: "chat-a",
} satisfies CanonicalChatRef;
const reply = { chat, messageId: "message-a" } satisfies SourceMessageRef;
const confirmed: SendOutcome = {
  kind: "saved",
  status: "source_confirmed",
  dispatchStarted: true,
};

async function start(drafts: r<DraftStore>, commandId = "command-a") {
  drafts.selectGroup(owner, chat, "group-a");
  drafts.setText(owner, chat, "hello");
  drafts.setReply(owner, chat, reply);
  const command = await drafts.beginSend(owner, chat, commandId);
  if (command === null) throw new Error("Send command missing");
  return command;
}

test("a send captures the draft and blocks another send until it settles, across group views", async () => {
  const drafts = new DraftStore();
  const command = await start(drafts);
  expect(command).toEqual({
    commandId: "command-a",
    text: "hello",
    replyTo: reply,
    draftRevision: 2,
    viewRevision: 1,
    activeGroupId: "group-a",
  });
  expect(drafts.read(owner, chat).send).toEqual(command);
  expect(drafts.waiting()).toEqual([
    { owner, chat, draft: drafts.read(owner, chat) },
  ]);
  expect(drafts.canSend(owner, chat)).toBe(false);
  expect(await drafts.beginSend(owner, chat, "command-b")).toBeNull();

  drafts.selectGroup(owner, chat, "group-b");
  drafts.selectGroup(owner, chat, "group-a");
  drafts.settleSend(owner, chat, "command-a", confirmed);
  // The view changed while sending, so the draft stays for the user.
  expect(drafts.read(owner, chat)).toMatchObject({
    text: "hello",
    replyTo: reply,
  });
  expect(drafts.canSend(owner, chat)).toBe(false);
  expect(drafts.waiting()).toEqual([]);
  expect(drafts.canSend("owner-b", chat)).toBe(false);
  drafts.setText("owner-b", chat, "other owner");
  expect(drafts.canSend("owner-b", chat)).toBe(true);
});

test("confirmed and dispatched-unknown sends clear only the exact unchanged draft", async () => {
  const confirmedDrafts = new DraftStore();
  await start(confirmedDrafts);
  confirmedDrafts.settleSend(owner, chat, "command-a", confirmed);
  expect(confirmedDrafts.read(owner, chat)).toMatchObject({
    text: "",
    revision: 3,
  });
  expect(confirmedDrafts.read(owner, chat).replyTo).toBeUndefined();
  expect(confirmedDrafts.read(owner, chat).send?.outcome).toEqual(confirmed);

  const editedDrafts = new DraftStore();
  await start(editedDrafts);
  editedDrafts.setText(owner, chat, "newer edit");
  editedDrafts.settleSend(owner, chat, "command-a", confirmed);
  expect(editedDrafts.read(owner, chat).text).toBe("newer edit");
  expect(editedDrafts.canSend(owner, chat)).toBe(true);

  const unknownDrafts = new DraftStore();
  await start(unknownDrafts);
  unknownDrafts.settleSend(owner, chat, "command-a", {
    kind: "saved",
    status: "outcome_unknown",
    dispatchStarted: true,
  });
  expect(unknownDrafts.read(owner, chat).text).toBe("");
  expect(await unknownDrafts.beginSend(owner, chat, "command-b")).toBeNull();
});

test("a failed or refused send keeps the draft for a deliberate send under a new id", async () => {
  const outcomes: SendOutcome[] = [
    { kind: "saved", status: "retryable_failure", dispatchStarted: false },
    { kind: "saved", status: "permanent_failure", dispatchStarted: false },
    { kind: "refused" },
  ];
  for (const outcome of outcomes) {
    const drafts = new DraftStore();
    await start(drafts);
    drafts.settleSend(owner, chat, "command-a", outcome);
    expect(drafts.read(owner, chat)).toMatchObject({
      text: "hello",
      replyTo: reply,
    });
    expect(drafts.canSend(owner, chat)).toBe(true);
    await expect(drafts.beginSend(owner, chat, "command-a")).rejects.toThrow(
      "A send command id is never reused",
    );
    const next = await drafts.beginSend(owner, chat, "command-b");
    expect(next?.commandId).toBe("command-b");
    expect(next?.text).toBe("hello");
  }
});

test("a late or foreign outcome never settles another send", async () => {
  const drafts = new DraftStore();
  await start(drafts);
  drafts.settleSend(owner, chat, "other-command", confirmed);
  expect(drafts.read(owner, chat).send?.outcome).toBeUndefined();
  drafts.settleSend(owner, chat, "command-a", { kind: "refused" });
  drafts.setText(owner, chat, "second");
  await drafts.beginSend(owner, chat, "command-b");
  drafts.settleSend(owner, chat, "command-a", confirmed);
  expect(drafts.read(owner, chat)).toMatchObject({
    text: "second",
    send: { commandId: "command-b" },
  });
  expect(drafts.read(owner, chat).send?.outcome).toBeUndefined();
});

test("a send whose command cannot be written is taken back and fails", async () => {
  const failure = new Error("Synthetic storage failure");
  const errors: unknown[] = [];
  const drafts = await DraftStore.open(
    {
      async load() {
        return [];
      },
      async save(_key: string, draft: r<ComposerDraft>) {
        if (draft.send !== undefined) throw failure;
      },
      async remove(_key: string) {},
    },
    (error: unknown) => errors.push(error),
  );
  drafts.setText(owner, chat, "hello");
  await expect(drafts.beginSend(owner, chat, "command-a")).rejects.toBe(
    failure,
  );
  expect(drafts.read(owner, chat)).toEqual({
    text: "hello",
    revision: 1,
    activeGroupId: null,
    viewRevision: 0,
  });
  expect(drafts.canSend(owner, chat)).toBe(true);
  await drafts.drain();
  expect(errors).toEqual([failure]);
});

test("reply selection is exact-chat scoped and revisioned with the composer", () => {
  const drafts = new DraftStore();
  drafts.selectGroup(owner, chat, "group-a");
  const before = drafts.read(owner, chat).revision;
  drafts.setReply(owner, chat, reply);
  expect(drafts.read(owner, chat).revision).toBe(before + 1);
  expect(drafts.read(owner, chat).replyTo).toEqual(reply);
  expect(() =>
    drafts.setReply(owner, chat, {
      ...reply,
      chat: { ...chat, conversationId: "other" },
    }),
  ).toThrow("Reply belongs to another chat");
  drafts.setReply(owner, chat, null);
  expect(drafts.read(owner, chat).replyTo).toBeUndefined();
});

test("listeners hear every draft change until removed", async () => {
  const drafts = new DraftStore();
  let heard = 0;
  const remove = drafts.subscribe(() => {
    heard += 1;
  });
  drafts.setText(owner, chat, "hello");
  await drafts.beginSend(owner, chat, "command-a");
  drafts.settleSend(owner, chat, "command-a", confirmed);
  expect(heard).toBe(3);
  remove();
  drafts.setText(owner, chat, "again");
  expect(heard).toBe(3);
});
