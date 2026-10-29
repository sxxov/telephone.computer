import { expect, test } from "bun:test";
import { nativeBridge } from "@common/contracts/native/bridge";
import type { LocalChange } from "@common/contracts/native/read-model";
import {
  createNativeBridge,
  createPlatformBridge,
  subscribeMediaChange,
  subscribeMetaLoginStep,
  subscribeReadModelChange,
  subscribeSyncStatusChange,
  type NativeBridgeModule,
} from "../../../packages/client/messenger/src/native/bridge";
import {
  coverageMethodSamples,
  invalidCoverageRequests,
} from "./coverage-samples";
import { invalidSetupRequests, setupMethodSamples } from "./setup-samples";
import { allInvalid, allSamples } from "./bridge-samples";
import { message } from "./read-model.support";

type Method = keyof typeof nativeBridge.methods;

const connection = {
  network: "whatsapp",
  connectionId: "c".repeat(48),
  generation: "g".repeat(48),
} as const;
const chatKey = "a".repeat(64);
const event = message(42, {
  messageId: "message-1",
  sentAt: "2026-10-01T08:00:00Z",
  text: "hello 你好",
  replyTo: { messageId: "message-0", partId: null },
});
const handle = `mxc://telephone.computer.local/${"a".repeat(48)}`;
const photo = { ...event, sequence: "43", media: handle, mediaKind: "image" };
const voiceNote = {
  ...photo,
  sequence: "44",
  mediaKind: "voice",
  mediaName: "Voice message.ogg",
  mediaSize: 20480,
  mediaDurationMs: 3000,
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
          titleNote: null,
          avatar: null,
          unreadCount: 3,
          lastEvent: event,
          kind: "group",
          lastSender: "Wei Jie",
          memberCount: 12,
          muted: true,
        },
      ],
      nextCursor: "next",
    },
  },
  readTimeline: {
    request: { ...connection, chatKey, beforeSeq: "43", limit: 50 },
    response: {
      chatKey,
      events: [voiceNote, photo, event],
      nextBeforeSeq: null,
    },
  },
  readMessages: {
    request: { ...connection, chatKey, messageIds: ["message-1", "message-2"] },
    response: { events: [event] },
  },
  markChatRead: {
    request: { ...connection, chatKey },
    response: { outcome: "done" },
  },
  countMutedChats: {
    request: { ...connection },
    response: { muted: 2 },
  },
  readMediaCacheSize: {
    request: { ...connection },
    response: { bytes: 88_080_384, files: 41 },
  },
  readAccountProfile: {
    request: { ...connection, accountId: "15550100001" },
    response: { phone: "+1 555-010-0001", handle: null, name: "Lychee" },
  },
  readMedia: {
    request: { ...connection, handle },
    response: {
      state: "ready",
      uri: "file:///data/user/0/app/no_backup/attachments/whatsapp/media-aa",
      mime: "image/png",
      code: null,
    },
  },
  getProfiles: {
    request: { ...connection, refs: ["peer"] },
    response: {
      profiles: [
        {
          userId: "peer",
          name: null,
          businessName: null,
          pushName: "Peer",
          phone: "+1 555-010-0002",
          avatar: null,
        },
      ],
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
  sendAttachment: {
    request: {
      ...sendChat,
      commandId: "command-2",
      caption: "the lunch place",
      file: {
        kind: "image",
        uri: "file:///data/user/0/app/cache/ImagePicker/lunch.jpg",
        name: "lunch.jpg",
        mime: "image/jpeg",
      },
      replyTo: { messageId: "message-1" },
    },
    response: {
      outcome: "saved",
      record: {
        ...sendRecord,
        commandId: "command-2",
        text: "the lunch place",
        attachment: { kind: "image", name: "lunch.jpg" },
      },
    },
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
  readSendCapability: {
    request: { ...sendChat },
    response: {
      canSend: true,
      canReply: true,
      attachmentKinds: ["image", "video", "audio", "file"],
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
  readSyncStatus: {
    request: { ...connection },
    response: {
      state: "running",
      queued: 3,
      historyRuns: 1,
      failed: 0,
      synced: 12,
      locksHeld: 1,
      waitingForLock: 1,
      working: 0,
      notEntitled: 2,
      quotaExhausted: 0,
      historyPaused: 0,
      lastSyncedAt: "2026-10-14T08:00:00Z",
      lastError: null,
    },
  },
  ...setupMethodSamples(connection),
  ...coverageMethodSamples(connection),
  ...allSamples(connection, chatKey, event),
  resumeSync: {
    request: { ...connection },
    response: {
      state: "running",
      queued: 4,
      historyRuns: 0,
      failed: 0,
      synced: 0,
      locksHeld: 0,
      waitingForLock: 0,
      working: 0,
      notEntitled: 0,
      quotaExhausted: 0,
      historyPaused: 0,
      lastSyncedAt: null,
      lastError: "chat_state",
    },
  },
  streamJob: {
    request: {
      ...sendChat,
      jobId: "job-1",
      kind: "refine",
      targetMessageId: "message-1",
      draft: { draftRevision: 4, text: "ok i come at 8", instruction: "" },
    },
    response: {
      state: "done",
      code: null,
      refined: { draftRevision: 4, text: "Yes, at 8! 我来了" },
    },
  },
  readJobStream: {
    request: { ...connection, jobId: "job-1" },
    response: { state: "failed", code: "invalid_window", refined: null },
  },
  startMetaLogin: {
    request: { ...connection },
    response: metaStep("starting"),
  },
  readMetaLoginStep: {
    request: { ...connection, attemptId: "attempt-1" },
    response: {
      ...metaStep("web_login_required"),
      stepToken: "token-1",
      web: {
        url: "https://www.instagram.com/accounts/login/",
        userAgent: "Mozilla/5.0 (X11; Linux x86_64)",
        finishedPattern: "^https://www\\.instagram\\.com/(?:\\?.*)?$",
        domains: ["instagram.com", "facebook.com"],
      },
      notice: "not_signed_in",
    },
  },
  submitMetaLoginStep: {
    request: { ...connection, attemptId: "attempt-1", stepToken: "token-1" },
    response: metaStep("starting"),
  },
  cancelMetaLogin: {
    request: { ...connection, attemptId: "attempt-1" },
    response: metaStep("cancelling"),
  },
  registerSourcePush: {
    request: {
      ...connection,
      endpoint: `https://relay.example.test/push/${"T".repeat(43)}`,
    },
    response: { registered: 1, unsupported: 0, loggedOut: 0 },
  },
  clearMediaCache: {
    request: { ...connection },
    response: { freedBytes: 52_428_800, files: 12 },
  },
  readAccountStatus: {
    request: { ...connection, accountId: "15550100001" },
    response: {
      state: "waiting",
      reason: "rate_limited",
      retryAt: "2026-10-17T09:10:00.000Z",
    },
  },
  unlinkAccount: {
    request: { ...connection, accountId: "15550100001" },
    response: { unlinkedAccounts: 1 },
  },
  eraseLocalData: {
    request: { ...connection },
    response: { unlinkedAccounts: 0 },
  },
};

function metaStep(status: string) {
  return { ...connection, attemptId: "attempt-1", status };
}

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
  const call: (value: never) => Promise<unknown> = bridge[method];
  return call(request as never);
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
    readMessages: [
      { ...connection, chatKey, messageIds: [] },
      { ...connection, chatKey, messageIds: Array(101).fill("m") as string[] },
      { ...connection, chatKey, messageIds: [""] },
      { ...connection, messageIds: ["message-1"] },
    ],
    markChatRead: [{ ...connection }, { ...connection, chatKey: "short" }],
    countMutedChats: [{ ...connection, chatKey }, { network: "whatsapp" }],
    readMediaCacheSize: [{ ...connection, handle }, { network: "whatsapp" }],
    readAccountProfile: [{ ...connection }, { ...connection, accountId: "" }],
    readMedia: [
      { ...connection },
      { ...connection, handle: handle.toUpperCase() },
      { ...connection, handle: `mxc://elsewhere.test/${"a".repeat(48)}` },
      { ...connection, handle: "file:///etc/hosts" },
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
    sendAttachment: [
      { ...sendChat, commandId: "command-1", file: { kind: "image" } },
      {
        ...sendChat,
        commandId: "command-1",
        file: { kind: "image", uri: "https://x.test/a.jpg", name: "a.jpg" },
      },
      {
        ...sendChat,
        commandId: "command-1",
        file: { kind: "sticker", uri: "file:///a.jpg", name: "a.jpg" },
      },
      {
        ...sendChat,
        commandId: "command-1",
        file: { kind: "file", uri: "file:///a.txt", name: "" },
      },
      {
        ...sendChat,
        commandId: "command-1",
        file: { kind: "file", uri: "file:///a.txt", name: "n".repeat(256) },
      },
      {
        ...sendChat,
        commandId: "command-1",
        file: { kind: "file", uri: "file:///a.txt", name: "a", mime: "TEXT" },
      },
      {
        ...sendChat,
        commandId: "command-1",
        location: { latitudeE6: 90_000_001, longitudeE6: 0 },
      },
      {
        ...sendChat,
        commandId: "command-1",
        location: { latitudeE6: 1.5, longitudeE6: 0 },
      },
      {
        ...sendChat,
        commandId: "command-1",
        location: { latitudeE6: 0, longitudeE6: 0, label: "x" },
      },
    ],
    readSendStatus: [{ ...sendChat }],
    listSends: [
      { ...sendChat, limit: 17 },
      { ...sendChat, limit: 1, beforeSeq: "0" },
    ],
    readSendCapability: [
      { ...sendChat, accountId: "" },
      { ...sendChat, extra: true },
    ],
    readReplyTarget: [{ ...sendChat, messageId: "" }],
    searchMessages: [
      { ...connection, query: "" },
      { ...connection, query: "x".repeat(257) },
      { ...connection, query: "hi", chatKey: "chat" },
      { ...connection, query: "hi", limit: 10 },
    ],
    readSyncStatus: [{ ...connection, chatKey }, { network: "whatsapp" }],
    resumeSync: [{ ...connection, chatKey }, { network: "whatsapp" }],
    ...invalidSetupRequests(connection, chatKey),
    ...invalidCoverageRequests(connection, chatKey),
    ...allInvalid(connection, chatKey),
    streamJob: [
      {
        ...sendChat,
        jobId: "job-1",
        kind: "window",
        targetMessageId: "m",
        draft: null,
      },
      {
        ...sendChat,
        jobId: "job 1",
        kind: "suggest",
        targetMessageId: "m",
        draft: null,
      },
      {
        ...sendChat,
        jobId: "job-1",
        kind: "refine",
        targetMessageId: "m",
        draft: { draftRevision: 1, text: "x".repeat(4001), instruction: "" },
      },
    ],
    readJobStream: [{ ...connection }, { ...connection, jobId: "" }],
    startMetaLogin: [{ ...connection, attemptId: "attempt-1" }],
    readMetaLoginStep: [{ ...connection }, { ...connection, attemptId: "" }],
    submitMetaLoginStep: [
      { ...connection, attemptId: "attempt-1" },
      { ...connection, attemptId: "attempt-1", stepToken: "" },
      // The finish carries no cookie and no field of any kind.
      { ...connection, attemptId: "attempt-1", stepToken: "t", cookies: "x" },
      {
        ...connection,
        attemptId: "attempt-1",
        stepToken: "t",
        fields: [{ id: "a", value: "x" }],
      },
    ],
    cancelMetaLogin: [{ ...connection, attemptId: "attempt-1", extra: 1 }],
    registerSourcePush: [
      { ...connection, endpoint: "http://relay.example.test/push/token" },
      { ...connection, endpoint: "https://relay.example.test/push/t?x=1" },
      {
        ...connection,
        endpoint: `https://relay.example.test/${"a".repeat(2048)}`,
      },
    ],
    clearMediaCache: [{ ...connection, handle }, { network: "whatsapp" }],
    readAccountStatus: [
      { ...connection },
      { ...connection, accountId: "" },
      { ...connection, accountId: "a".repeat(257) },
      { ...connection, accountId: "15550100001", all: true },
    ],
    unlinkAccount: [
      { ...connection },
      { ...connection, accountId: "" },
      { ...connection, accountId: "a".repeat(257) },
      { ...connection, accountId: "15550100001", all: true },
    ],
    eraseLocalData: [{ ...connection, accountId: "15550100001" }],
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

test("sync status and Meta step hints are parsed per event and invalid ones dropped", () => {
  const fake = fakeNative(() => "{}");
  const synced: unknown[] = [];
  const steps: unknown[] = [];
  const statuses = subscribeSyncStatusChange(fake.native, (change) =>
    synced.push(change),
  );
  fake.emit(JSON.stringify(connection));
  fake.emit(JSON.stringify({ network: "whatsapp" }));
  statuses.remove();
  const meta = subscribeMetaLoginStep(fake.native, (change) =>
    steps.push(change),
  );
  fake.emit(JSON.stringify({ ...connection, attemptId: "attempt-1" }));
  fake.emit(JSON.stringify(connection));
  meta.remove();
  expect(synced).toEqual([connection]);
  expect(steps).toEqual([{ ...connection, attemptId: "attempt-1" }]);
});

test("media hints name a handle; invalid ones are dropped", () => {
  const fake = fakeNative(() => "{}");
  const received: unknown[] = [];
  const hints = subscribeMediaChange(fake.native, (change) =>
    received.push(change),
  );
  fake.emit(JSON.stringify({ ...connection, handle }));
  fake.emit(JSON.stringify({ ...connection, handle: "mxc://x/y" }));
  fake.emit(JSON.stringify(connection));
  hints.remove();
  expect(received).toEqual([{ ...connection, handle }]);
  expect(fake.listening()).toBe(false);
});

test("platform calls round-trip through the native module without naming a network", async () => {
  expect(Object.keys(nativeBridge.platform)).toEqual([
    "readDeviceSecurity",
    "prepareLocalDatabaseDirectory",
    "readPushToken",
    "setPushRegistration",
    "clearPushRegistration",
    "setNotificationFocus",
    "readNotificationAuthorization",
    "requestNotificationAuthorization",
    "readNotificationSettings",
    "setNotificationSettings",
    "scheduleBackgroundSync",
    "startPairingGuide",
    "showPairingCode",
    "endPairingCode",
    "openWhatsApp",
    "openFile",
    "clearAttachmentCopies",
  ]);
  const calls: { method: string; request: unknown }[] = [];
  let reply = JSON.stringify({ passcodeSet: false });
  const platform = createPlatformBridge({
    callPlatform: async (method: string, request: string) => {
      calls.push({ method, request: JSON.parse(request) });
      return reply;
    },
  });
  expect(Object.keys(platform)).toEqual(Object.keys(nativeBridge.platform));
  expect(await platform.readDeviceSecurity({})).toEqual({ passcodeSet: false });
  reply = JSON.stringify({ passcodeSet: true, addedLater: 1 });
  expect(await platform.readDeviceSecurity({})).toMatchObject({
    passcodeSet: true,
  });
  expect(calls).toEqual([
    { method: "readDeviceSecurity", request: {} },
    { method: "readDeviceSecurity", request: {} },
  ]);
  for (const invalid of ["not json", "{}", '{"passcodeSet":"no"}']) {
    reply = invalid;
    await expect(platform.readDeviceSecurity({})).rejects.toThrow(
      "Invalid native readDeviceSecurity response",
    );
  }
  await expect(
    platform.readDeviceSecurity({ network: "whatsapp" } as never),
  ).rejects.toThrow("Invalid native readDeviceSecurity request");
  expect(calls).toHaveLength(5);
});

test("push platform calls carry the FCM token and a registration's network, and nothing else", async () => {
  const calls: { method: string; request: unknown }[] = [];
  let reply = JSON.stringify({ token: null });
  const platform = createPlatformBridge({
    callPlatform: async (method: string, request: string) => {
      calls.push({ method, request: JSON.parse(request) });
      return reply;
    },
  });
  expect(await platform.readPushToken({})).toEqual({ token: null });
  reply = JSON.stringify({ token: "fcm:APA91b-token_1" });
  expect(await platform.readPushToken({})).toEqual({
    token: "fcm:APA91b-token_1",
  });
  reply = JSON.stringify({ token: "has spaces" });
  await expect(platform.readPushToken({})).rejects.toThrow(
    "Invalid native readPushToken response",
  );
  reply = JSON.stringify({ armed: true });
  expect(
    await platform.setPushRegistration({
      network: "whatsapp",
      registrationId: "registration-1",
    }),
  ).toEqual({ armed: true });
  await expect(
    platform.setPushRegistration({
      network: "whatsapp",
      registrationId: "registration-1",
      manageToken: "secret",
    } as never),
  ).rejects.toThrow("Invalid native setPushRegistration request");
  reply = JSON.stringify({ cleared: 1 });
  expect(await platform.clearPushRegistration({ network: "whatsapp" })).toEqual(
    { cleared: 1 },
  );
  await expect(
    platform.clearPushRegistration({
      network: "whatsapp",
      registrationId: "registration-1",
    } as never),
  ).rejects.toThrow("Invalid native clearPushRegistration request");
  expect(calls.map((call: r<{ method: string }>) => call.method)).toEqual([
    "readPushToken",
    "readPushToken",
    "readPushToken",
    "setPushRegistration",
    "clearPushRegistration",
  ]);
});

test("notification platform calls carry a chat key and a switch, and nothing else", async () => {
  const chatKey = "c".repeat(64);
  const calls: { method: string; request: unknown }[] = [];
  let reply = JSON.stringify({ chatKey });
  const platform = createPlatformBridge({
    callPlatform: async (method: string, request: string) => {
      calls.push({ method, request: JSON.parse(request) });
      return reply;
    },
  });
  expect(
    await platform.setNotificationFocus({ chatKey, focused: true }),
  ).toEqual({ chatKey });
  reply = JSON.stringify({ chatKey: null });
  expect(
    await platform.setNotificationFocus({ chatKey, focused: false }),
  ).toEqual({ chatKey: null });
  await expect(
    platform.setNotificationFocus({ chatKey: "not-a-key", focused: true }),
  ).rejects.toThrow("Invalid native setNotificationFocus request");
  reply = JSON.stringify({ previews: true });
  expect(await platform.readNotificationSettings({})).toEqual({
    previews: true,
  });
  reply = JSON.stringify({ previews: false });
  expect(await platform.setNotificationSettings({ previews: false })).toEqual({
    previews: false,
  });
  reply = JSON.stringify({ previews: "no" });
  await expect(platform.readNotificationSettings({})).rejects.toThrow(
    "Invalid native readNotificationSettings response",
  );
  await expect(
    platform.setNotificationSettings({
      previews: true,
      sender: "x",
    } as never),
  ).rejects.toThrow("Invalid native setNotificationSettings request");
  expect(calls).toEqual([
    { method: "setNotificationFocus", request: { chatKey, focused: true } },
    { method: "setNotificationFocus", request: { chatKey, focused: false } },
    { method: "readNotificationSettings", request: {} },
    { method: "setNotificationSettings", request: { previews: false } },
    { method: "readNotificationSettings", request: {} },
  ]);
});
