import { expect, test } from "bun:test";
import { nativeBridge } from "@common/contracts/native/bridge";
import type { LocalChange } from "@common/contracts/native/read-model";
import {
  createNativeBridge,
  subscribeReadModelChange,
  type NativeBridgeModule,
} from "../../../packages/client/messenger/src/native/bridge";

type Method = keyof typeof nativeBridge.methods;

const connection = {
  network: "whatsapp",
  connectionId: "c".repeat(48),
  generation: "g".repeat(48),
} as const;
const chatKey = "a".repeat(64);
const event = {
  sequence: "42",
  messageId: "message-1",
  partId: "",
  senderId: "peer",
  sentAt: "2026-10-01T08:00:00Z",
  text: "hello 你好",
  edited: false,
  removed: false,
  replyTo: { messageId: "message-0", partId: null },
  media: null,
};

const sendChat = {
  ...connection,
  accountId: "60123456789",
  conversationId: "120363000000000000@g.us",
};
const sendRecord = {
  commandId: "command-1",
  sequence: "7",
  submittedAt: "2026-10-13T08:00:00Z",
  dispatchStarted: true,
  status: "source_confirmed",
  text: "on my way 我来了",
  replyTo: { messageId: "message-1", partId: null },
  echo: null,
  removed: false,
};

// One valid request and response per generated method. The record type makes
// a new bridge method fail to compile here until it has a round trip.
const samples: Record<Method, { request: unknown; response: unknown }> = {
  listChats: {
    request: { ...connection, limit: 2, cursor: "opaque" },
    response: {
      chats: [
        {
          chatKey,
          network: "whatsapp",
          accountId: "account",
          conversationId: "chat@s.whatsapp.net",
          title: "Family",
          avatar: null,
          unreadCount: 3,
          lastEvent: event,
        },
      ],
      nextCursor: "next",
    },
  },
  readTimeline: {
    request: { ...connection, chatKey, beforeSeq: "43", limit: 50 },
    response: { chatKey, events: [event], nextBeforeSeq: null },
  },
  getProfiles: {
    request: { ...connection, refs: ["peer"] },
    response: {
      profiles: [{ userId: "peer", displayName: "Peer", avatar: null }],
    },
  },
  sendMessage: {
    request: {
      ...sendChat,
      commandId: "command-1",
      text: "on my way 我来了",
      replyTo: { messageId: "message-1", revisionId: "2" },
    },
    response: { outcome: "saved", record: sendRecord },
  },
  readSendStatus: {
    request: { ...sendChat, commandId: "command-1" },
    response: { commandId: "command-1", record: null },
  },
  listSends: {
    request: { ...sendChat, beforeSeq: "8", limit: 16 },
    response: {
      records: [
        {
          ...sendRecord,
          text: null,
          replyTo: null,
          echo: { messageId: "message-9", partId: "" },
        },
      ],
      nextBeforeSeq: "7",
    },
  },
  readReplyTarget: {
    request: { ...sendChat, messageId: "message-1", partId: "" },
    response: {
      kind: "observed",
      canReply: true,
      partId: "",
      revisionId: null,
      commandId: null,
      text: "hello",
    },
  },
  searchMessages: {
    request: { ...connection, query: "明天见 kafé", chatKey, cursor: "41" },
    response: {
      matches: [
        {
          chatKey,
          accountId: "account",
          conversationId: "chat@s.whatsapp.net",
          title: null,
          event,
        },
      ],
      nextCursor: "40",
      indexing: false,
    },
  },
};

interface FakeCall {
  network: string;
  method: string;
  request: unknown;
}

function fakeNative(reply: r<(method: string) => string>): {
  native: NativeBridgeModule;
  calls: FakeCall[];
  emit(change: unknown): void;
  listening(): boolean;
} {
  const calls: FakeCall[] = [];
  let listener: r<(event: r<{ change: unknown }>) => void> | undefined;
  return {
    calls,
    native: {
      call: async (network: string, method: string, request: string) => {
        calls.push({ network, method, request: JSON.parse(request) });
        return reply(method);
      },
      addListener: (_event, next) => {
        listener = next;
        return {
          remove: () => {
            listener = undefined;
          },
        };
      },
    },
    emit: (change: unknown) => listener?.({ change }),
    listening: () => listener !== undefined,
  };
}

function invoke(
  bridge: r<ReturnType<typeof createNativeBridge>>,
  method: Method,
  request: unknown,
): Promise<unknown> {
  // The fake checks the JSON the client sends; the client validates it first.
  switch (method) {
    case "listChats":
      return bridge.listChats(request as never);
    case "readTimeline":
      return bridge.readTimeline(request as never);
    case "getProfiles":
      return bridge.getProfiles(request as never);
    case "sendMessage":
      return bridge.sendMessage(request as never);
    case "readSendStatus":
      return bridge.readSendStatus(request as never);
    case "listSends":
      return bridge.listSends(request as never);
    case "readReplyTarget":
      return bridge.readReplyTarget(request as never);
    case "searchMessages":
      return bridge.searchMessages(request as never);
  }
}

test("the generated client exposes exactly the contract's methods", () => {
  const { native } = fakeNative(() => "{}");
  expect(Object.keys(createNativeBridge(native)).sort()).toEqual(
    Object.keys(nativeBridge.methods).sort(),
  );
});

test("every method round-trips through the native module and parses its response", async () => {
  for (const [method, sample] of Object.entries(samples) as [
    Method,
    (typeof samples)[Method],
  ][]) {
    const fake = fakeNative((called) =>
      JSON.stringify(samples[called as Method].response),
    );
    const bridge = createNativeBridge(fake.native);
    expect(await invoke(bridge, method, sample.request)).toEqual(
      sample.response,
    );
    expect(fake.calls).toEqual([
      { network: "whatsapp", method, request: sample.request },
    ]);
  }
});

test("responses accept undeclared additions and reject missing or malformed fields", async () => {
  for (const [method, sample] of Object.entries(samples) as [
    Method,
    (typeof samples)[Method],
  ][]) {
    const extended = { ...(sample.response as object), addedLater: 1 };
    const accepting = createNativeBridge(
      fakeNative(() => JSON.stringify(extended)).native,
    );
    expect(await invoke(accepting, method, sample.request)).toMatchObject(
      sample.response as object,
    );
    for (const reply of ["not json", "{}", "null", '{"kind":"other"}']) {
      const rejecting = createNativeBridge(fakeNative(() => reply).native);
      await expect(invoke(rejecting, method, sample.request)).rejects.toThrow(
        `Invalid native ${method} response`,
      );
    }
  }
});

test("invalid requests never reach the native module", async () => {
  const fake = fakeNative(() => "{}");
  const bridge = createNativeBridge(fake.native);
  const invalid: Record<Method, unknown[]> = {
    listChats: [
      { ...connection, limit: 0 },
      { ...connection, limit: 101 },
      { ...connection, limit: 1, sample: true },
      { ...connection, network: "telegram", limit: 1 },
    ],
    readTimeline: [
      { ...connection, chatKey: "A".repeat(64), limit: 1 },
      { ...connection, chatKey, beforeSeq: "0", limit: 1 },
    ],
    getProfiles: [
      { ...connection, refs: [] },
      { ...connection, refs: ["x".repeat(257)] },
    ],
    sendMessage: [
      { ...sendChat, commandId: "command-1", text: "" },
      { ...sendChat, commandId: "", text: "hi" },
      { ...sendChat, commandId: "command-1", text: "x".repeat(32_001) },
      { ...connection, commandId: "command-1", text: "hi" },
      {
        ...sendChat,
        commandId: "command-1",
        text: "hi",
        replyTo: { messageId: "message-1", chat: sendChat },
      },
    ],
    readSendStatus: [{ ...sendChat }],
    listSends: [
      { ...sendChat, limit: 17 },
      { ...sendChat, limit: 1, beforeSeq: "0" },
    ],
    readReplyTarget: [{ ...sendChat, messageId: "" }],
    searchMessages: [
      { ...connection, query: "" },
      { ...connection, query: "x".repeat(257) },
      { ...connection, query: "hi", chatKey: "chat" },
      { ...connection, query: "hi", limit: 10 },
    ],
  };
  for (const [method, requests] of Object.entries(invalid) as [
    Method,
    unknown[],
  ][])
    for (const request of requests)
      await expect(invoke(bridge, method, request)).rejects.toThrow(
        `Invalid native ${method} request`,
      );
  expect(fake.calls).toEqual([]);
});

test("read model change events deliver parsed chat keys and drop invalid hints", () => {
  const fake = fakeNative(() => "{}");
  const received: r<LocalChange>[] = [];
  const subscription = subscribeReadModelChange(fake.native, (change) => {
    received.push(change);
  });
  const change = { ...connection, chatKeys: [chatKey], maxSequence: "7" };
  const extended = { ...change, maxSequence: null, extra: 1 };
  fake.emit(JSON.stringify(change));
  fake.emit(JSON.stringify(extended));
  for (const invalid of [
    "not json",
    JSON.stringify({ ...change, chatKeys: ["short"] }),
    JSON.stringify({ ...change, chatKeys: undefined }),
    { already: "parsed" },
  ])
    fake.emit(invalid);
  expect(received).toEqual([change, extended]);
  subscription.remove();
  expect(fake.listening()).toBe(false);
});
