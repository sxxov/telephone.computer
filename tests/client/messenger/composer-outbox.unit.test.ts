import { expect, test } from "bun:test";
import { DraftStore } from "../../../packages/client/messenger/src/data/drafts";
import { Outbox } from "../../../packages/client/messenger/src/features/composer/outbox";
import {
  sendState,
  sendStateText,
} from "../../../packages/client/messenger/src/features/composer/send-state";
import { createNativeBridge } from "../../../packages/client/messenger/src/native/bridge";
import {
  chat,
  commandIds,
  connection,
  FakeSendRuntime,
  memoryRows,
  owner,
} from "./send.support";

function outboxFor(
  drafts: r<DraftStore>,
  runtime: r<FakeSendRuntime>,
  ids = commandIds(),
) {
  const errors: unknown[] = [];
  const outbox = new Outbox(
    drafts,
    createNativeBridge(runtime.native),
    ids.next,
    (error: unknown) => errors.push(error),
  );
  return { outbox, ids, errors };
}

function state(drafts: r<DraftStore>, outbox: Outbox) {
  return sendState(drafts.read(owner, chat), outbox.note(owner, chat));
}

test("a send command id is never reused: each explicit send gets a new one, and a waiting send keeps its own", async () => {
  const runtime = new FakeSendRuntime();
  const drafts = new DraftStore();
  const { outbox, ids } = outboxFor(drafts, runtime);

  drafts.setText(owner, chat, "first");
  expect(await outbox.send(owner, chat, connection)).toBe(true);
  expect(state(drafts, outbox)).toEqual({ kind: "sent" });
  expect(drafts.read(owner, chat).text).toBe("");
  // A sent draft is never sent again; an empty one never starts.
  expect(await outbox.send(owner, chat, connection)).toBe(false);

  drafts.setText(owner, chat, "second");
  runtime.next = { status: "retryable_failure", dispatchStarted: false };
  await outbox.send(owner, chat, connection);
  expect(state(drafts, outbox)).toEqual({ kind: "not_sent", refused: false });
  expect(drafts.read(owner, chat).text).toBe("second");

  // Sending again after a failure is a new send with a new id.
  runtime.next = { status: "source_confirmed", dispatchStarted: true };
  runtime.online = false;
  await outbox.send(owner, chat, connection);
  expect(state(drafts, outbox)).toEqual({ kind: "queued", reason: "offline" });
  expect(await outbox.send(owner, chat, connection)).toBe(false);
  await outbox.deliver(owner, chat, connection);
  runtime.online = true;
  await outbox.deliver(owner, chat, connection);
  expect(state(drafts, outbox)).toEqual({ kind: "sent" });

  expect(ids.issued).toEqual(["command-1", "command-2", "command-3"]);
  expect(runtime.sentIds()).toEqual([
    "command-1",
    "command-2",
    "command-3",
    "command-3",
    "command-3",
  ]);
  expect(
    [...runtime.saved.values()].map((record) => [
      record.commandId,
      record.text,
    ]),
  ).toEqual([
    ["command-1", "first"],
    ["command-2", "second"],
    ["command-3", "second"],
  ]);
});

test("an id the store already used is refused before it reaches the runtime", async () => {
  const runtime = new FakeSendRuntime();
  const drafts = new DraftStore();
  const { outbox, errors } = outboxFor(drafts, runtime, {
    issued: [],
    next: () => "same-id",
  });
  drafts.setText(owner, chat, "first");
  runtime.next = { status: "retryable_failure", dispatchStarted: false };
  await outbox.send(owner, chat, connection);
  expect(await outbox.send(owner, chat, connection)).toBe(false);
  expect(runtime.sentIds()).toEqual(["same-id"]);
  expect(errors).toHaveLength(1);
  expect(String(errors[0])).toContain("A send command id is never reused");
});

test("a waiting send survives an app restart and goes out under the same command id", async () => {
  const runtime = new FakeSendRuntime();
  runtime.online = false;
  const { rows, persistence } = memoryRows();
  const before = await DraftStore.open(persistence, () => undefined);
  const first = outboxFor(before, runtime);
  before.setText(owner, chat, "send me later");
  await first.outbox.send(owner, chat, connection);
  await before.drain();
  expect(rows.size).toBe(1);

  // A new process: the drafts reopen from their rows, with a new outbox.
  runtime.online = true;
  const after = await DraftStore.open(persistence, () => undefined);
  const second = outboxFor(after, runtime, commandIds("restart"));
  expect(after.read(owner, chat).send?.commandId).toBe("command-1");
  await second.outbox.flush([{ ...connection, generation: "h".repeat(48) }]);
  expect(second.ids.issued).toEqual([]);
  expect(runtime.sentIds()).toEqual(["command-1", "command-1"]);
  expect(after.read(owner, chat).text).toBe("");
  expect(state(after, second.outbox)).toEqual({ kind: "sent" });
});

test("a send the runtime saved before the app stopped is read, never sent again", async () => {
  const runtime = new FakeSendRuntime();
  const { persistence } = memoryRows();
  const before = await DraftStore.open(persistence, () => undefined);
  before.setText(owner, chat, "hello");
  await before.beginSend(owner, chat, "command-1");
  // Dispatch began, then the app stopped before the outcome was saved.
  runtime.save("command-1", "hello", "queued", true);

  const after = await DraftStore.open(persistence, () => undefined);
  const { outbox } = outboxFor(after, runtime);
  await outbox.flush([connection]);
  expect(runtime.sentIds()).toEqual([]);
  expect(after.read(owner, chat).send?.outcome).toEqual({
    kind: "saved",
    status: "outcome_unknown",
    dispatchStarted: true,
  });
  expect(state(after, outbox)).toEqual({ kind: "unknown" });
  expect(await outbox.send(owner, chat, connection)).toBe(false);
});

test("a failed native call leaves the send waiting and reports the failure", async () => {
  const runtime = new FakeSendRuntime();
  const drafts = new DraftStore();
  const { outbox, errors } = outboxFor(drafts, runtime);
  drafts.setText(owner, chat, "hello");
  runtime.failing = new Error("Local connector is closed, opening or closing");
  await outbox.send(owner, chat, connection);
  expect(errors).toEqual([runtime.failing]);
  expect(state(drafts, outbox)).toEqual({
    kind: "queued",
    reason: "unreachable",
  });
  runtime.failing = null;
  await outbox.flush([connection]);
  expect(state(drafts, outbox)).toEqual({ kind: "sent" });
  expect(runtime.sentIds()).toEqual(["command-1"]);
});

test("a refused send is not sent and the draft stays for the user", async () => {
  const runtime = new FakeSendRuntime();
  runtime.refuses = true;
  const drafts = new DraftStore();
  const { outbox } = outboxFor(drafts, runtime);
  drafts.setText(owner, chat, "hello");
  await outbox.send(owner, chat, connection);
  expect(state(drafts, outbox)).toEqual({ kind: "not_sent", refused: true });
  expect(drafts.read(owner, chat).text).toBe("hello");
  expect(drafts.canSend(owner, chat)).toBe(true);
});

test("sends reach the runtime one at a time, and a send in flight is not delivered twice", async () => {
  const runtime = new FakeSendRuntime();
  const drafts = new DraftStore();
  const { outbox } = outboxFor(drafts, runtime);
  const other = { ...chat, conversationId: "120363000000000002@g.us" };
  drafts.setText(owner, chat, "one");
  drafts.setText(owner, other, "two");
  const release = runtime.hold();
  const sends = [
    outbox.send(owner, chat, connection),
    outbox.send(owner, other, connection),
  ];
  await runtime.untilCalls(1);
  expect(outbox.note(owner, chat)).toBe("sending");
  expect(state(drafts, outbox)).toEqual({ kind: "sending" });
  const repeat = outbox.flush([connection]);
  release();
  await Promise.all([...sends, repeat]);
  expect(runtime.maxInFlight).toBe(1);
  expect(runtime.sentIds()).toEqual(["command-1", "command-2"]);
  expect(drafts.waiting()).toEqual([]);
});

test("the composer names each send state (U05)", () => {
  const lines = (
    [
      { kind: "sending" },
      { kind: "queued", reason: "offline" },
      { kind: "queued", reason: "unreachable" },
      { kind: "sent" },
      { kind: "unknown" },
      { kind: "not_sent", refused: false },
      { kind: "not_sent", refused: true },
      { kind: "failed" },
    ] as const
  ).map((value) => sendStateText(value, "whatsapp"));
  expect(lines).toEqual([
    "Sending…",
    "Waiting for WhatsApp to connect. It sends then.",
    "Could not reach WhatsApp. It sends when WhatsApp is back.",
    "Sent to WhatsApp.",
    "Sent, but WhatsApp did not confirm it. It was not sent again.",
    "Not sent. Send again to retry.",
    "Not sent. This chat or reply cannot take it.",
    "WhatsApp could not send this message.",
  ]);
  expect(sendStateText({ kind: "none" }, "whatsapp")).toBeNull();
});
