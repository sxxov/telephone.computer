import { expect, mock, test } from "bun:test";

import type {
  LocalConnection,
  LocalConnectorChange,
  LocalConnectorEvent,
  LocalSendCursor,
  LocalReplyTarget,
  LocalSendCommand,
  LocalSendPage,
  LocalSendRecord,
  LocalSendStatus,
} from "@common/contracts/connector";
import type {
  CanonicalChatRef,
  SourceMessageRef,
} from "@common/contracts/source";
import {
  LocalSendCommand as LocalSendCommandSchema,
  MAX_LOCAL_REPLY_TARGET_BYTES,
  MAX_LOCAL_SEND_PAGE_BYTES,
} from "@common/contracts/connector";

const calls: { name: string; args: string[] }[] = [];
let handlers: Record<string, (args: r<string[]>) => Promise<string>> = {};
let localChangeListener: ((change: unknown) => void) | null = null;

await mock.module(
  "../../../packages/client/messenger/modules/connector-runtime",
  () => ({
    ConnectorRuntime: {
      sendLocalMessage: (
        connectionId: r<string>,
        generation: r<string>,
        command: r<string>,
      ) => invoke("send", [connectionId, generation, command]),
      readLocalSendStatus: (
        connectionId: r<string>,
        generation: r<string>,
        chat: r<string>,
        commandId: r<string>,
      ) => invoke("status", [connectionId, generation, chat, commandId]),
      readLocalSendStatuses: (
        connectionId: r<string>,
        generation: r<string>,
        chat: r<string>,
        cursor: r<string>,
        limit: r<number>,
      ) =>
        invoke("page", [connectionId, generation, chat, cursor, String(limit)]),
      readLocalReplyTarget: (
        connectionId: r<string>,
        generation: r<string>,
        source: r<string>,
      ) => invoke("reply", [connectionId, generation, source]),
      addListener: (
        event: r<"onLocalChange">,
        listener: r<(change: unknown) => void>,
      ) => {
        if (event !== "onLocalChange")
          throw new Error("Unexpected native event");
        localChangeListener = listener;
        return {
          remove: () => {
            localChangeListener = null;
          },
        };
      },
    },
  }),
);

async function invoke(name: r<string>, args: r<string[]>): Promise<string> {
  calls.push({ name, args: [...args] });
  const handler = handlers[name];
  if (handler === undefined) throw new Error(`Unexpected native ${name} call`);
  return handler(args);
}

const {
  readConnectorReplyTarget,
  readConnectorSendStatus,
  readConnectorSendStatuses,
  sendConnectorMessage,
  subscribeConnectorChanges,
} =
  await import("../../../packages/client/messenger/src/connectors/runtime.js");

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
const source = { chat, messageId: "message-a" } satisfies SourceMessageRef;

function observedEvent(
  eventSource: r<SourceMessageRef>,
  overrides: r<Partial<Extract<LocalConnectorEvent, { kind: "message" }>>> = {},
): Extract<LocalConnectorEvent, { kind: "message" }> {
  return {
    version: 1,
    kind: "message",
    sequence: "1",
    eventId: "event-a",
    connectionId: connection.connectionId,
    generation: connection.generation,
    source: eventSource,
    senderId: "sender-a",
    sourceTimestamp: "2026-10-06T00:00:00.000Z",
    text: "quoted message",
    ...overrides,
  };
}

function record(overrides: r<Partial<LocalSendRecord>> = {}): LocalSendRecord {
  const value: LocalSendRecord = {
    commandId: "command-a",
    sourceTransactionId: "transaction-a",
    eventId: "event-a",
    sequence: "1",
    submittedAt: "2026-10-06T00:00:00.000Z",
    dispatchStarted: true,
    status: "source_confirmed",
    display: { kind: "provisional", text: "hello" },
    ...overrides,
  };
  return value;
}

function savedStatus(
  recordValue: r<LocalSendRecord> = record(),
  resultChat: r<CanonicalChatRef> = chat,
  generation: string = connection.generation,
): LocalSendStatus {
  const value: LocalSendStatus = {
    version: 1,
    connectionId: connection.connectionId,
    generation,
    chat: resultChat,
    kind: "saved",
    record: recordValue,
  };
  return value;
}

function page(
  items: r<LocalSendRecord[]> = [record()],
  nextCursor: r<LocalSendCursor> | null = null,
): LocalSendPage {
  const value: LocalSendPage = {
    version: 1,
    connectionId: connection.connectionId,
    generation: connection.generation,
    chat,
    items: [...items],
    nextCursor,
  };
  return value;
}

function reset(): void {
  calls.length = 0;
  handlers = {};
  localChangeListener = null;
}

test("send snapshots command and handle before awaiting native, then checks returned identity", async () => {
  reset();
  let continueNative: ((raw: string) => void) | undefined;
  handlers.send = async () =>
    new Promise((resolve: r<(raw: string) => void>) => {
      continueNative = resolve;
    });
  const command: LocalSendCommand = {
    version: 1,
    connectionId: connection.connectionId,
    generation: connection.generation,
    commandId: "command-a",
    chat,
    text: "你好 🌱\nhello",
    replyTo: source,
  };
  const pending = sendConnectorMessage(connection, command);
  command.text = "mutated";
  if (command.replyTo === undefined) throw new Error("Reply snapshot missing");
  command.replyTo.messageId = "mutated-source";
  const call = calls.at(0);
  if (call === undefined) throw new Error("Native send was not called");
  expect(call.name).toBe("send");
  const encodedCommand = call.args[2];
  if (encodedCommand === undefined) throw new Error("Native command missing");
  const nativeCommand = LocalSendCommandSchema.assert(
    JSON.parse(encodedCommand),
  );
  expect(nativeCommand.text).toBe("你好 🌱\nhello");
  expect(nativeCommand.replyTo?.messageId).toBe("message-a");
  continueNative?.(JSON.stringify(savedStatus()));
  await expect(pending).resolves.toMatchObject({
    kind: "saved",
    record: { commandId: "command-a" },
  });
});

test("send and status reject foreign command, handle, chat, and reply identity", async () => {
  reset();
  const command: LocalSendCommand = {
    version: 1,
    connectionId: connection.connectionId,
    generation: connection.generation,
    commandId: "command-a",
    chat,
    text: "hello",
  };
  handlers.send = async () =>
    JSON.stringify(savedStatus(record(), { ...chat, conversationId: "other" }));
  await expect(sendConnectorMessage(connection, command)).rejects.toThrow(
    "Send result identity mismatch",
  );
  handlers.send = async () =>
    JSON.stringify(savedStatus(record(), chat, "old-generation"));
  await expect(sendConnectorMessage(connection, command)).rejects.toThrow(
    "Send result identity mismatch",
  );
  handlers.send = async () =>
    JSON.stringify(savedStatus(record({ commandId: "other-command" })));
  await expect(sendConnectorMessage(connection, command)).rejects.toThrow(
    "Send result identity mismatch",
  );

  handlers.status = async () =>
    JSON.stringify({
      version: 1,
      connectionId: connection.connectionId,
      generation: connection.generation,
      chat,
      kind: "absent",
      commandId: "other-command",
    });
  await expect(
    readConnectorSendStatus(connection, chat, "command-a"),
  ).rejects.toThrow("Send recovery identity mismatch");
});

test("page snapshots cursor, checks bounded UTF-8 payload, order, display, and cursor identity", async () => {
  reset();
  let continueNative: ((raw: string) => void) | undefined;
  handlers.page = async () =>
    new Promise((resolve: r<(raw: string) => void>) => {
      continueNative = resolve;
    });
  const cursor = {
    version: 1,
    connectionId: connection.connectionId,
    generation: connection.generation,
    chat,
    beforeSequence: "4",
  } as const;
  const pending = readConnectorSendStatuses(connection, chat, cursor, 4);
  const pageCall = calls.at(0);
  const encodedCursor = pageCall?.args[3];
  if (encodedCursor === undefined) throw new Error("Native cursor missing");
  expect(JSON.parse(encodedCursor)).toEqual(cursor);
  continueNative?.(
    JSON.stringify(
      page([record({ sequence: "3" }), record({ sequence: "2" })]),
    ),
  );
  await expect(pending).resolves.toMatchObject({
    items: [{ sequence: "3" }, { sequence: "2" }],
  });

  handlers.page = async () =>
    JSON.stringify(
      page([record({ sequence: "2" }), record({ sequence: "3" })]),
    );
  await expect(
    readConnectorSendStatuses(connection, chat, null, 4),
  ).rejects.toThrow("Send page ordinal order mismatch");
  handlers.page = async () =>
    JSON.stringify(page(undefined, { ...cursor, beforeSequence: "9" }));
  await expect(
    readConnectorSendStatuses(connection, chat, null, 4),
  ).rejects.toThrow("Send page cursor mismatch");
  const exactBound = JSON.stringify(page());
  handlers.page = async () =>
    exactBound +
    " ".repeat(
      MAX_LOCAL_SEND_PAGE_BYTES -
        new TextEncoder().encode(exactBound).byteLength,
    );
  await expect(
    readConnectorSendStatuses(connection, chat, null, 4),
  ).resolves.toMatchObject({ items: [{ sequence: "1" }] });
  handlers.page = async () => " ".repeat(MAX_LOCAL_SEND_PAGE_BYTES + 1);
  await expect(
    readConnectorSendStatuses(connection, chat, null, 4),
  ).rejects.toThrow("Send page exceeds bound");
  handlers.page = async () =>
    JSON.stringify(
      page([
        record({
          display: {
            kind: "removed",
            source: { ...source, chat: { ...chat, conversationId: "other" } },
          },
        }),
      ]),
    );
  await expect(
    readConnectorSendStatuses(connection, chat, null, 4),
  ).rejects.toThrow("Foreign send removal");
});

test("reply lookup returns strict observed, accepted-send, and unavailable results", async () => {
  reset();
  const actualSource = {
    ...source,
    partId: "part-a",
    revisionId: "revision-current",
  };
  const observed: LocalReplyTarget = {
    version: 1,
    connectionId: connection.connectionId,
    generation: connection.generation,
    chat,
    source,
    kind: "observed",
    event: observedEvent(actualSource),
    canReply: true,
  };
  handlers.reply = async () => JSON.stringify(observed);
  await expect(readConnectorReplyTarget(connection, source)).resolves.toEqual(
    observed,
  );

  const accepted: LocalReplyTarget = {
    version: 1,
    connectionId: connection.connectionId,
    generation: connection.generation,
    chat,
    source,
    kind: "accepted_local_send",
    commandId: "command-a",
    text: "accepted provisional text",
  };
  handlers.reply = async () => JSON.stringify(accepted);
  await expect(readConnectorReplyTarget(connection, source)).resolves.toEqual(
    accepted,
  );
  expect(accepted).not.toHaveProperty("event");

  const unavailable: LocalReplyTarget = {
    version: 1,
    connectionId: connection.connectionId,
    generation: connection.generation,
    chat,
    source,
    kind: "unavailable",
  };
  handlers.reply = async () => JSON.stringify(unavailable);
  await expect(readConnectorReplyTarget(connection, source)).resolves.toEqual(
    unavailable,
  );

  handlers.reply = async () =>
    JSON.stringify({ ...observed, source: { ...source, partId: "other" } });
  await expect(readConnectorReplyTarget(connection, source)).rejects.toThrow(
    "Reply lookup identity mismatch",
  );
});

test("observed reply requires exact current chat, message and any requested part or revision", async () => {
  reset();
  const requested = { ...source, partId: "part-a", revisionId: "revision-a" };
  const valid: LocalReplyTarget = {
    version: 1,
    connectionId: connection.connectionId,
    generation: connection.generation,
    chat,
    source: requested,
    kind: "observed",
    event: observedEvent(requested),
    canReply: false,
  };
  handlers.reply = async () => JSON.stringify(valid);
  await expect(
    readConnectorReplyTarget(connection, requested),
  ).resolves.toEqual(valid);

  const invalidEvents = [
    observedEvent(requested, { connectionId: "old-connection" }),
    observedEvent(requested, { generation: "old-generation" }),
    observedEvent({
      ...requested,
      chat: { ...chat, conversationId: "other-chat" },
    }),
    observedEvent({ ...requested, messageId: "other-message" }),
    observedEvent({ ...requested, partId: "other-part" }),
    observedEvent({ ...requested, revisionId: "other-revision" }),
  ];
  for (const event of invalidEvents) {
    handlers.reply = async () => JSON.stringify({ ...valid, event });
    await expect(
      readConnectorReplyTarget(connection, requested),
    ).rejects.toThrow("Reply observation identity mismatch");
  }

  const omittedRevision = { ...source, partId: "part-a" };
  handlers.reply = async () =>
    JSON.stringify({
      ...valid,
      source: omittedRevision,
      event: observedEvent({
        ...omittedRevision,
        revisionId: "current-revision",
      }),
    });
  await expect(
    readConnectorReplyTarget(connection, omittedRevision),
  ).resolves.toMatchObject({
    kind: "observed",
    source: omittedRevision,
    event: { source: { revisionId: "current-revision" } },
  });
});

test("reply lookup enforces complete UTF-8 response bound including escaped text", async () => {
  reset();
  const target: LocalReplyTarget = {
    version: 1,
    connectionId: connection.connectionId,
    generation: connection.generation,
    chat,
    source,
    kind: "accepted_local_send",
    commandId: "command-a",
    text: "hello",
  };
  const exactBound = JSON.stringify(target);
  handlers.reply = async () =>
    exactBound +
    " ".repeat(
      MAX_LOCAL_REPLY_TARGET_BYTES -
        new TextEncoder().encode(exactBound).byteLength,
    );
  await expect(readConnectorReplyTarget(connection, source)).resolves.toEqual(
    target,
  );
  handlers.reply = async () =>
    "🌱".repeat(Math.ceil(MAX_LOCAL_REPLY_TARGET_BYTES / 4) + 1);
  await expect(readConnectorReplyTarget(connection, source)).rejects.toThrow(
    "Reply lookup exceeds bound",
  );
});

test("connector change subscription emits only validated exact-handle content-free hints and detaches", () => {
  reset();
  let changes = 0;
  const subscription = subscribeConnectorChanges(connection, () => {
    changes += 1;
  });
  const listener = localChangeListener;
  if (listener === null) throw new Error("Native listener was not registered");
  const current: LocalConnectorChange = { ...connection };

  listener(current);
  expect(changes).toBe(1);
  listener("not-an-identity-object");
  listener({ ...current, generation: "old-generation" });
  listener({ ...current, connectionId: "other-connection" });
  listener({ ...current, network: "instagram" });
  listener({ ...current, text: "private message content" });
  expect(changes).toBe(1);

  subscription.remove();
  expect(localChangeListener).toBeNull();
});
