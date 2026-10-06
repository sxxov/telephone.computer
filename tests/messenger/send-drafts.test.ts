import { expect, test } from "bun:test";

import type {
  LocalConnection,
  LocalSendRecord,
  LocalSendStatus,
} from "../../packages/contracts/src/connector.js";
import type {
  CanonicalChatRef,
  SourceMessageRef,
} from "../../packages/contracts/src/source.js";
import { DraftStore } from "../../messenger/src/data/drafts.js";

const owner = "owner-a";
const connection = {
  version: 1,
  network: "whatsapp",
  connectionId: "connection-a",
  generation: "generation-a",
} satisfies LocalConnection;
const chat = {
  network: "whatsapp",
  accountId: "account-a",
  conversationId: "chat-a",
} satisfies CanonicalChatRef;
const reply = { chat, messageId: "message-a" } satisfies SourceMessageRef;

function result(
  commandId: string,
  status:
    | "source_confirmed"
    | "outcome_unknown"
    | "retryable_failure"
    | "permanent_failure",
  generation: string = connection.generation,
  recordOverrides: r<Partial<LocalSendRecord>> = {},
): LocalSendStatus {
  const record: LocalSendRecord = {
    commandId,
    sourceTransactionId: "transaction-a",
    eventId: "event-a",
    sequence: "1",
    submittedAt: "2026-10-06T00:00:00.000Z",
    dispatchStarted: status !== "retryable_failure",
    status,
    display: { kind: "provisional", text: "hello" },
    ...recordOverrides,
  };
  const saved: LocalSendStatus = {
    version: 1,
    connectionId: connection.connectionId,
    generation,
    chat,
    kind: "saved",
    record,
  };
  return saved;
}

function start(drafts: r<DraftStore>, commandId = "command-a") {
  drafts.selectGroup(owner, chat, "group-a");
  drafts.setText(owner, chat, "hello");
  drafts.setReply(owner, chat, reply);
  const ticket = drafts.beginSend(owner, connection, chat, commandId);
  if (ticket === null) throw new Error("Send ticket missing");
  return ticket;
}

test("submission is App-owned across remounts and group switches, and snapshots ticket data", () => {
  const drafts = new DraftStore();
  const ticket = start(drafts);
  ticket.command.text = "mutated ticket";
  const saved = drafts.readSubmission(owner, chat);
  expect(saved?.active).toBe(true);
  expect(saved?.ticket.command.text).toBe("hello");
  expect(drafts.canSend(owner, chat)).toBe(false);

  drafts.selectGroup(owner, chat, "group-b");
  drafts.selectGroup(owner, chat, "group-a");
  drafts.finishSend(ticket, result("command-a", "source_confirmed"));
  expect(drafts.read(owner, chat)).toMatchObject({
    text: "hello",
    replyTo: reply,
  });
  expect(drafts.canSend(owner, chat)).toBe(false);
  expect(drafts.readSubmission("owner-b", chat)).toBeNull();
  expect(drafts.canSend("owner-b", chat)).toBe(true);
});

test("confirmed and started-unknown clear only the exact unchanged draft and view", () => {
  const confirmedDrafts = new DraftStore();
  const confirmed = start(confirmedDrafts);
  confirmedDrafts.finishSend(
    confirmed,
    result("command-a", "source_confirmed"),
  );
  expect(confirmedDrafts.read(owner, chat)).toMatchObject({
    text: "",
    revision: 3,
  });
  expect(confirmedDrafts.read(owner, chat).replyTo).toBeUndefined();

  const editedDrafts = new DraftStore();
  const edited = start(editedDrafts);
  editedDrafts.setText(owner, chat, "newer edit");
  editedDrafts.finishSend(edited, result("command-a", "source_confirmed"));
  expect(editedDrafts.read(owner, chat).text).toBe("newer edit");

  const switchedDrafts = new DraftStore();
  const switched = start(switchedDrafts);
  switchedDrafts.selectGroup(owner, chat, "group-b");
  switchedDrafts.finishSend(switched, result("command-a", "source_confirmed"));
  expect(switchedDrafts.read(owner, chat).text).toBe("hello");

  const unknownDrafts = new DraftStore();
  const unknown = start(unknownDrafts);
  unknownDrafts.finishSend(unknown, result("command-a", "outcome_unknown"));
  expect(unknownDrafts.read(owner, chat).text).toBe("");
  expect(
    unknownDrafts.beginSend(owner, connection, chat, "retry-command"),
  ).toBeNull();
});

test("absent result and pre-dispatch failure allow deliberate retry without automatic dispatch", () => {
  const drafts = new DraftStore();
  const first = start(drafts);
  drafts.finishSend(first, {
    version: 1,
    connectionId: connection.connectionId,
    generation: connection.generation,
    chat,
    kind: "absent",
    commandId: "command-a",
  });
  expect(drafts.canSend(owner, chat)).toBe(true);
  expect(drafts.read(owner, chat).text).toBe("hello");

  const retry = drafts.beginSend(owner, connection, chat, "command-b");
  expect(retry?.command.commandId).toBe("command-b");
  if (retry === null) throw new Error("Retry ticket missing");
  drafts.finishSend(retry, result("command-b", "retryable_failure"));
  expect(drafts.canSend(owner, chat)).toBe(true);
  expect(drafts.read(owner, chat).text).toBe("hello");

  const next = drafts.beginSend(owner, connection, chat, "command-c");
  expect(next?.command.commandId).toBe("command-c");
});

test("late callbacks cannot finish a replacement submission and recovery copies native results", () => {
  const drafts = new DraftStore();
  const first = start(drafts);
  drafts.finishSend(first, {
    version: 1,
    connectionId: connection.connectionId,
    generation: connection.generation,
    chat,
    kind: "absent",
    commandId: "command-a",
  });
  const second = drafts.beginSend(owner, connection, chat, "command-b");
  if (second === null) throw new Error("Replacement ticket missing");
  drafts.finishSend(first, result("command-a", "source_confirmed"));
  expect(drafts.readSubmission(owner, chat)?.ticket.command.commandId).toBe(
    "command-b",
  );
  expect(drafts.beginSend(owner, connection, chat, "retry-command")).toBeNull();

  const native = result("command-b", "retryable_failure");
  drafts.recoverSend(second, native, connection);
  if (native.kind === "saved") native.record.status = "source_confirmed";
  const saved = drafts.readSubmission(owner, chat);
  expect(saved?.result?.kind).toBe("saved");
  if (saved?.result?.kind === "saved")
    expect(saved.result.record.status).toBe("retryable_failure");
});

test("replacement generation recovery closes old attempt, while wrong submission identity is rejected", () => {
  const drafts = new DraftStore();
  const ticket = start(drafts);
  const currentConnection = { ...connection, generation: "generation-b" };
  drafts.recoverSend(
    ticket,
    result("command-a", "outcome_unknown", "generation-b"),
    currentConnection,
  );
  expect(drafts.readSubmission(owner, chat)?.generation).toBe("generation-b");
  expect(
    drafts.beginSend(owner, currentConnection, chat, "retry-command"),
  ).toBeNull();
  expect(() =>
    drafts.recoverSend(
      ticket,
      result("other-command", "source_confirmed", "generation-b"),
      currentConnection,
    ),
  ).toThrow("Send recovery belongs to another submission");
});

test("foreign finish result leaves the active submission locked", () => {
  const drafts = new DraftStore();
  const ticket = start(drafts);
  expect(() =>
    drafts.finishSend(ticket, result("other-command", "source_confirmed")),
  ).toThrow("Send recovery belongs to another submission");
  expect(drafts.readSubmission(owner, chat)?.active).toBe(true);
  expect(drafts.canSend(owner, chat)).toBe(false);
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
