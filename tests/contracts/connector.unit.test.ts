import { expect, test } from "bun:test";

import {
  LocalConnectorEvent,
  LocalEventPage,
  LocalPaidPreparationResult,
  LocalPaidPreparationScope,
  LocalPreparationCursor,
  LocalRecentEventPage,
  LocalRecentSequence,
  LocalPaidChatTerminalLookup,
  LocalSavedPaidUploadReady,
  LocalSavedPaidUploadResult,
  LinkedAccountPage,
  MetaLoginStatus,
  MetaLoginSubmission,
  LocalHistoryCancel,
  LocalHistoryPageRequest,
  LocalHistoryState,
  LocalSendCommand,
  MAX_LOCAL_PAGE_EVENTS,
  MAX_LOCAL_TEXT_LENGTH,
  MAX_META_LOGIN_FIELDS,
  MAX_META_LOGIN_INSTRUCTIONS_LENGTH,
  MAX_META_LOGIN_OPTIONS,
  MAX_META_LOGIN_VALUE_LENGTH,
  WhatsAppLoginStatus,
  WhatsAppPreparationLink,
  WhatsAppPhoneNumber,
} from "@telephone/contracts/connector";
import {
  LocalSourceInstanceId,
  OpaqueId,
  SourceMessageRef,
} from "@telephone/contracts/source";

const chat = {
  network: "whatsapp",
  accountId: "linked-account",
  conversationId: "source-chat",
};

const message = {
  version: 1,
  kind: "message",
  sequence: "1",
  eventId: "$local-observation-1:telephone.local",
  connectionId: "local-connection",
  generation: "opening-1",
  source: { chat, messageId: "source-message" },
  senderId: "source-sender",
  sourceTimestamp: "2026-09-28T08:00:00Z",
  text: "hello",
};

function fillJsonToByteLength(
  value: r<Record<string, unknown>>,
  keys: r<readonly string[]>,
  targetBytes: number,
): Record<string, unknown> {
  const base: Record<string, unknown> = structuredClone(value);
  for (const key of keys) setString(base, key, "a");
  const remaining =
    targetBytes - new TextEncoder().encode(JSON.stringify(base)).byteLength;
  if (remaining < 0)
    throw new Error("Fixture exceeds requested JSON byte length");

  const nullCount = Math.floor(remaining / 6);
  let nullsLeft = nullCount;
  for (const key of keys) {
    const count = Math.min(255, nullsLeft);
    const current = getString(base, key);
    setString(base, key, `${current}${"\u0000".repeat(count)}`);
    nullsLeft -= count;
  }
  if (nullsLeft !== 0)
    throw new Error("Fixture has insufficient opaque ID capacity");

  let asciiLeft = remaining % 6;
  for (const key of keys) {
    const current = getString(base, key);
    const count = Math.min(256 - current.length, asciiLeft);
    setString(base, key, `${current}${"a".repeat(count)}`);
    asciiLeft -= count;
  }
  if (asciiLeft !== 0)
    throw new Error("Fixture has insufficient byte adjustment capacity");
  return base;
}

function getString(value: r<Record<string, unknown>>, path: string): string {
  const [parentPath, property] = path.includes(".")
    ? [
        path.slice(0, path.lastIndexOf(".")),
        path.slice(path.lastIndexOf(".") + 1),
      ]
    : ["", path];
  const parent = parentPath === "" ? value : value[parentPath];
  if (typeof parent !== "object" || parent === null || Array.isArray(parent))
    throw new Error("Opaque ID fixture parent is not an object");
  const result = (parent as Record<string, unknown>)[property];
  if (typeof result !== "string")
    throw new Error("Opaque ID fixture is not a string");
  return result;
}

function setString(
  value: wr<Record<string, unknown>>,
  path: string,
  next: string,
): void {
  const [parentPath, property] = path.includes(".")
    ? [
        path.slice(0, path.lastIndexOf(".")),
        path.slice(path.lastIndexOf(".") + 1),
      ]
    : ["", path];
  const parent = parentPath === "" ? value : value[parentPath];
  if (typeof parent !== "object" || parent === null || Array.isArray(parent))
    throw new Error("Opaque ID fixture parent is not an object");
  if (parentPath === "") {
    (value as Record<string, unknown>)[property] = next;
  } else {
    (value[parentPath] as Record<string, unknown>)[property] = next;
  }
}

test("saved upload terminal lookup keeps its 4096-byte boundary", () => {
  const lookup = {
    registrationId: "registration-1",
    sourceLinkId: "source-link-1",
    ownerConnectionId: "owner-connection-1",
    localConnectionId: "a".repeat(48),
    connectionGeneration: "b".repeat(48),
    linkEpoch: "c".repeat(48),
    batchId: "batch-1",
    windowId: "1",
    windowIdentityDigest: "1".repeat(64),
    bodySha256: "2".repeat(64),
  };
  const exact = fillJsonToByteLength(
    lookup,
    ["registrationId", "sourceLinkId", "ownerConnectionId", "batchId"],
    4096,
  );
  expect(new TextEncoder().encode(JSON.stringify(exact)).byteLength).toBe(4096);
  expect(LocalPaidChatTerminalLookup.allows(exact)).toBe(true);

  const oversized = fillJsonToByteLength(
    lookup,
    ["registrationId", "sourceLinkId", "ownerConnectionId", "batchId"],
    4097,
  );
  expect(new TextEncoder().encode(JSON.stringify(oversized)).byteLength).toBe(
    4097,
  );
  expect(LocalPaidChatTerminalLookup.allows(oversized)).toBe(false);
});

test("saved upload result preserves original batch generation and transport identity", () => {
  const originalGeneration = "1".repeat(48);
  const currentGeneration = "2".repeat(48);
  const scope = {
    version: 1,
    controlOrigin: "https://control.example",
    actorId: "actor-1",
    installationId: "installation-1",
    registrationId: "registration-1",
    sourceLinkId: "source-link-1",
    ownerConnectionId: "owner-connection-1",
    connectionId: "a".repeat(48),
    network: "whatsapp",
    accountId: "account-1",
    linkEpoch: "b".repeat(48),
    groupId: "group-1",
    portalId: "portal-1",
    accessRevision: 4,
    ruleRevision: 5,
    selectionMode: "all",
    assignmentId: "assignment-1",
    assignmentEpoch: 6,
  } as const;
  const lookup = {
    registrationId: scope.registrationId,
    sourceLinkId: scope.sourceLinkId,
    ownerConnectionId: scope.ownerConnectionId,
    localConnectionId: scope.connectionId,
    connectionGeneration: originalGeneration,
    linkEpoch: scope.linkEpoch,
    batchId: "batch-1",
    windowId: "2",
    windowIdentityDigest: "1".repeat(64),
    bodySha256: "2".repeat(64),
  };
  const ready = {
    version: 1,
    kind: "saved_ready",
    connectionId: scope.connectionId,
    generation: currentGeneration,
    scope,
    scopeId: "1",
    windowId: "2",
    windowAfter: "0",
    windowThrough: "2",
    windowIdentityDigest: "1".repeat(64),
    subsetAfter: "0",
    originalGeneration,
    originalTransport: {
      sessionId: "original-session",
      reservationId: "original-reservation",
      workerFence: 7,
      leaseId: "original-lease",
      leaseGeneration: 8,
    },
    subsetThrough: "2",
    encoderVersion: 1,
    batchId: "3".repeat(64),
    bodyJson: "{}",
    bodySha256: "2".repeat(64),
    bodyBytes: 2,
    observationCount: 1,
    lookup,
    lookupDigest: "4".repeat(64),
    bindingDigest: "5".repeat(64),
    memberDigest: "6".repeat(64),
  } as const;

  expect(LocalSavedPaidUploadReady.allows(ready)).toBe(true);
  const parsed = LocalSavedPaidUploadReady.assert(ready);
  expect(parsed.generation).toBe(currentGeneration);
  expect(parsed.originalGeneration).toBe(originalGeneration);
  expect(parsed.lookup.connectionGeneration).toBe(originalGeneration);
  expect(LocalSavedPaidUploadResult.assert(ready)).toEqual(ready);
  expect(
    LocalSavedPaidUploadReady.allows({
      ...ready,
      originalTransport: {
        ...ready.originalTransport,
        grantId: "fresh-grant-must-not-be-saved-here",
      },
    }),
  ).toBe(false);
  expect(
    LocalSavedPaidUploadReady.allows({ ...ready, socketId: "fresh-socket" }),
  ).toBe(false);
});

test("local event pages accept bounded source identity without Matrix IDs", () => {
  expect(LocalConnectorEvent.allows(message)).toBe(true);
  expect(
    LocalConnectorEvent.allows({
      ...message,
      observedAt: "2026-09-28T08:00:01Z",
    }),
  ).toBe(true);
  expect(
    LocalConnectorEvent.allows({ ...message, observedAt: "unknown" }),
  ).toBe(false);
  expect(
    LocalEventPage.allows({
      version: 1,
      connectionId: "local-connection",
      generation: "opening-1",
      events: [message],
      next: "1",
    }),
  ).toBe(true);
  expect(
    LocalConnectorEvent.allows({ ...message, matrixRoomId: "!room" }),
  ).toBe(false);
  expect(
    LocalConnectorEvent.allows({
      ...message,
      source: { ...message.source, chat: { ...chat, accountId: "" } },
    }),
  ).toBe(false);
  expect(LocalConnectorEvent.allows({ ...message, sequence: "01" })).toBe(
    false,
  );
  expect(LocalConnectorEvent.allows({ ...message, version: 2 })).toBe(false);
  expect(LocalConnectorEvent.allows({ ...message, eventId: "" })).toBe(false);
  expect(
    LocalConnectorEvent.allows({
      version: 1,
      kind: "message_changed",
      sequence: "2",
      eventId: "$local-observation-2:telephone.local",
      connectionId: "local-connection",
      generation: "opening-1",
      source: message.source,
      change: "edit",
      text: "corrected",
    }),
  ).toBe(true);
  expect(
    LocalConnectorEvent.allows({
      ...message,
      text: "x".repeat(MAX_LOCAL_TEXT_LENGTH + 1),
    }),
  ).toBe(false);
  expect(
    LocalEventPage.allows({
      version: 1,
      connectionId: "local-connection",
      generation: "opening-1",
      events: Array(MAX_LOCAL_PAGE_EVENTS + 1).fill(message),
    }),
  ).toBe(false);
});

test("original message time is an exact UTC WhatsApp message timestamp", () => {
  expect(LocalConnectorEvent.allows(message)).toBe(true);
  expect(
    LocalConnectorEvent.allows({
      ...message,
      sourceTimestamp: "2026-09-28T08:00:00.123456789Z",
      originalMessageAt: "2026-09-28T08:00:00.123456789Z",
    }),
  ).toBe(true);
  expect(
    LocalConnectorEvent.allows({
      ...message,
      sourceTimestamp: "2026-09-28T08:00:00.12Z",
      originalMessageAt: "2026-09-28T08:00:00.12Z",
    }),
  ).toBe(true);

  for (const originalMessageAt of ["", null]) {
    expect(LocalConnectorEvent.allows({ ...message, originalMessageAt })).toBe(
      false,
    );
  }
  expect(
    LocalConnectorEvent.allows({
      ...message,
      originalMessageAt: "2026-09-28T08:00:00+00:00",
    }),
  ).toBe(false);
  expect(
    LocalConnectorEvent.allows({
      ...message,
      sourceTimestamp: "2026-09-28T08:00:00.123456789Z",
      originalMessageAt: "2026-09-28T08:00:00.123456788Z",
    }),
  ).toBe(false);
  expect(
    LocalConnectorEvent.allows({
      ...message,
      source: {
        ...message.source,
        chat: { ...chat, network: "instagram" },
      },
      originalMessageAt: message.sourceTimestamp,
    }),
  ).toBe(false);
  expect(
    LocalConnectorEvent.allows({
      ...message,
      kind: "message_changed",
      change: "edit",
      originalMessageAt: message.sourceTimestamp,
    }),
  ).toBe(false);
});

test("recent event pages bind one account and return descending bounded sequences", () => {
  const recent = (sequence: string, messageId: string) => ({
    ...message,
    sequence,
    source: { chat, messageId },
  });
  const page = {
    version: 1,
    connectionId: "local-connection",
    generation: "opening-1",
    accountId: "linked-account",
    events: [
      recent("9223372036854775807", "newest"),
      recent("9", "middle"),
      recent("2", "oldest"),
    ],
    nextOlderThan: "2",
  };

  expect(LocalRecentSequence.allows("9223372036854775807")).toBe(true);
  expect(LocalRecentSequence.allows("9223372036854775808")).toBe(false);
  expect(LocalRecentSequence.allows("0002")).toBe(false);
  expect(LocalRecentSequence.allows("0")).toBe(false);
  expect(LocalRecentSequence.allows("12345678901234567890")).toBe(false);
  expect(LocalRecentEventPage.allows(page)).toBe(true);
  expect(
    page.events.map((event: r<(typeof page.events)[number]>) => event.sequence),
  ).toEqual(["9223372036854775807", "9", "2"]);
  expect(LocalRecentEventPage.allows({ ...page, accountId: "" })).toBe(false);
  expect(LocalRecentEventPage.allows({ ...page, accountId: undefined })).toBe(
    false,
  );
  expect(LocalRecentEventPage.allows({ ...page, nextOlderThan: "02" })).toBe(
    false,
  );
  expect(
    LocalRecentEventPage.allows({
      ...page,
      nextOlderThan: "9223372036854775808",
    }),
  ).toBe(false);
});

test("message changes may omit observed time but validate it when present", () => {
  const change = {
    version: 1,
    kind: "message_changed",
    sequence: "2",
    eventId: "$local-observation-2:telephone.local",
    connectionId: "local-connection",
    generation: "opening-1",
    source: message.source,
    change: "edit",
    text: "corrected",
  };
  expect(LocalConnectorEvent.allows(change)).toBe(true);
  expect(
    LocalConnectorEvent.allows({
      ...change,
      observedAt: "2026-09-28T08:00:01Z",
    }),
  ).toBe(true);
  expect(LocalConnectorEvent.allows({ ...change, observedAt: "unknown" })).toBe(
    false,
  );
});

test("whole-message delete observations need only source identity and observation time", () => {
  const deletion = {
    version: 1,
    kind: "message_changed",
    sequence: "3",
    eventId: "$local-observation-3:telephone.local",
    connectionId: "local-connection",
    generation: "opening-1",
    source: message.source,
    change: "delete",
    observedAt: "2026-09-28T08:00:01Z",
  };

  expect(LocalConnectorEvent.allows(deletion)).toBe(true);
  expect(
    LocalEventPage.allows({
      version: 1,
      connectionId: "local-connection",
      generation: "opening-1",
      events: [deletion],
      next: "3",
    }),
  ).toBe(true);
  expect(
    LocalRecentEventPage.allows({
      version: 1,
      connectionId: "local-connection",
      generation: "opening-1",
      accountId: "linked-account",
      events: [deletion],
      nextOlderThan: "3",
    }),
  ).toBe(true);
});

test("linked account pages contain bounded local identity only", () => {
  const page = {
    version: 1,
    network: "whatsapp",
    connectionId: "local-connection",
    generation: "opening-1",
    accounts: [{ accountId: "linked-account" }],
    nextAfterAccountId: "linked-account",
  };
  expect(LinkedAccountPage.allows(page)).toBe(true);
  expect(LinkedAccountPage.allows({ ...page, accounts: [] })).toBe(true);
  expect(LinkedAccountPage.allows({ ...page, network: "unknown" })).toBe(false);
  expect(
    LinkedAccountPage.allows({ ...page, accounts: [{ accountId: "" }] }),
  ).toBe(false);
  expect(
    LinkedAccountPage.allows({
      ...page,
      accounts: [{ accountId: "linked-account", session: "secret" }],
    }),
  ).toBe(false);
});

test("history requests keep checkpoint and availability separate from local event sequence", () => {
  const request = {
    version: 1,
    connectionId: "local-connection",
    generation: "opening-1",
    chat,
    requestId: "history-1",
    expectedCheckpoint: null,
    maxMessages: 100,
  };
  expect(LocalHistoryPageRequest.allows(request)).toBe(true);
  expect(LocalHistoryPageRequest.allows({ ...request, maxMessages: 101 })).toBe(
    false,
  );
  expect(
    LocalHistoryPageRequest.allows({ ...request, sourceCursor: "opaque" }),
  ).toBe(false);
  expect(
    LocalHistoryCancel.allows({
      version: 1,
      connectionId: request.connectionId,
      generation: request.generation,
      chat,
      requestId: request.requestId,
    }),
  ).toBe(true);
  const state = {
    version: 1,
    connectionId: request.connectionId,
    generation: request.generation,
    chat,
    checkpointId: null,
    availability: { kind: "unknown" },
    request: { requestId: request.requestId, status: "waiting_for_source" },
  };
  expect(LocalHistoryState.allows(state)).toBe(true);
  expect(
    LocalHistoryState.allows({
      ...state,
      availability: { kind: "source_limited", reasonCode: "source_capability" },
      request: {
        requestId: request.requestId,
        status: "accepted",
        resultingCheckpointId: "checkpoint-1",
        acceptedMessages: 3,
        duplicateMessages: 1,
      },
    }),
  ).toBe(true);
  expect(
    LocalHistoryState.allows({
      ...state,
      availability: { kind: "source_limited" },
    }),
  ).toBe(false);
  expect(
    LocalHistoryState.allows({
      ...state,
      request: { requestId: request.requestId, status: "accepted" },
    }),
  ).toBe(false);
  expect(LocalHistoryState.allows({ ...state, next: "1" })).toBe(false);
});

test("send commands require an explicit verified local routing handle", () => {
  const command = {
    version: 1,
    connectionId: "local-connection",
    generation: "opening-1",
    commandId: "send-1",
    chat,
    text: "hello",
  };

  expect(LocalSendCommand.allows(command)).toBe(true);
  expect(LocalSendCommand.allows({ ...command, connectionId: "" })).toBe(false);
  expect(LocalSendCommand.allows({ ...command, groupId: "paid-group" })).toBe(
    false,
  );
  expect(
    LocalSendCommand.allows({
      ...command,
      replyTo: { chat: { ...chat, accountId: "other" }, messageId: "m" },
    }),
  ).toBe(true);
});

test("source part identity distinguishes omitted, empty, and named parts", () => {
  const source = { chat, messageId: "multipart-1" };
  expect(SourceMessageRef.allows(source)).toBe(true);
  expect(SourceMessageRef.allows({ ...source, partId: "" })).toBe(true);
  expect(SourceMessageRef.allows({ ...source, partId: "image-1" })).toBe(true);
  expect(SourceMessageRef.allows({ ...source, partId: 0 })).toBe(false);
  expect(SourceMessageRef.allows({ ...source, partId: null })).toBe(false);
  expect(SourceMessageRef.allows({ ...source, partId: "x".repeat(257) })).toBe(
    false,
  );
  expect(
    LocalConnectorEvent.allows({
      ...message,
      source: { ...source, partId: "" },
      replyTo: { ...source, partId: "image-1" },
    }),
  ).toBe(true);
});

test("WhatsApp phone pairing statuses carry only bounded display data", () => {
  const attemptId = "native-attempt-1";
  expect(
    WhatsAppLoginStatus.allows({ version: 1, attemptId, status: "starting" }),
  ).toBe(true);
  expect(
    WhatsAppLoginStatus.allows({
      version: 1,
      attemptId,
      status: "phone_number_required",
    }),
  ).toBe(true);
  expect(
    WhatsAppLoginStatus.allows({
      version: 1,
      attemptId,
      status: "pairing_code_ready",
      pairingCode: "1234-ABCD",
    }),
  ).toBe(true);
  expect(
    WhatsAppLoginStatus.allows({
      version: 1,
      attemptId,
      status: "linked",
      accountId: "source-account",
    }),
  ).toBe(true);
  expect(
    WhatsAppLoginStatus.allows({
      version: 1,
      attemptId,
      status: "failed",
      code: "unsupported_auth_step",
    }),
  ).toBe(true);
  expect(
    WhatsAppLoginStatus.allows({
      version: 1,
      attemptId,
      status: "pairing_code_ready",
      pairingCode: "1234-ABCD",
      data: "unexpected payload",
    }),
  ).toBe(false);
  expect(
    WhatsAppLoginStatus.allows({
      version: 1,
      attemptId,
      status: "pairing_code_ready",
      pairingCode: "invalid-code",
    }),
  ).toBe(false);
  expect(
    WhatsAppLoginStatus.allows({
      version: 1,
      attemptId,
      status: "pairing_code_ready",
      pairingCode: "1234-UABC",
    }),
  ).toBe(false);
  expect(
    WhatsAppLoginStatus.allows({
      version: 2,
      attemptId,
      status: "starting",
    }),
  ).toBe(false);
  expect(
    WhatsAppLoginStatus.allows({
      version: 1,
      attemptId: "x".repeat(257),
      status: "starting",
    }),
  ).toBe(false);
  expect(WhatsAppPhoneNumber.allows("+60123456789")).toBe(true);
  expect(WhatsAppPhoneNumber.allows("0123456789")).toBe(false);
  expect(WhatsAppPhoneNumber.allows("+1234567890123456")).toBe(false);
});

test("Meta login statuses expose bounded current-step fields only", () => {
  const envelope = {
    version: 1,
    connectionId: "local-connection",
    generation: "opening-1",
    network: "instagram",
    attemptId: "attempt-1",
  };
  const input = {
    ...envelope,
    status: "input_required",
    stepToken: "step-1",
    instructions: "Enter your password",
    canGoBack: false,
    fields: [
      { id: "password", type: "password", label: "Password" },
      {
        id: "challenge",
        type: "select",
        label: "Choose a verification method",
        options: [
          { id: "sms", label: "Text message" },
          { id: "email", label: "Email" },
        ],
      },
    ],
  };

  expect(MetaLoginStatus.allows({ ...envelope, status: "starting" })).toBe(
    true,
  );
  expect(MetaLoginStatus.allows(input)).toBe(true);
  expect(
    MetaLoginStatus.allows({ ...envelope, status: "waiting_for_approval" }),
  ).toBe(true);
  expect(
    MetaLoginStatus.allows({
      ...envelope,
      status: "linked",
      accountId: "verified-account",
    }),
  ).toBe(true);
  expect(MetaLoginStatus.allows({ ...envelope, status: "cancelling" })).toBe(
    true,
  );
  expect(MetaLoginStatus.allows({ ...envelope, status: "cancelled" })).toBe(
    true,
  );
  expect(
    MetaLoginStatus.allows({
      ...envelope,
      status: "failed",
      code: "unsupported_auth_step",
    }),
  ).toBe(true);
  expect(
    MetaLoginStatus.allows({
      ...envelope,
      network: "whatsapp",
      status: "starting",
    }),
  ).toBe(false);
  expect(MetaLoginStatus.allows({ ...input, cookies: "secret" })).toBe(false);
  expect(MetaLoginStatus.allows({ ...input, rawHttp: "response" })).toBe(false);
  expect(
    MetaLoginStatus.allows({
      ...input,
      instructions: "x".repeat(MAX_META_LOGIN_INSTRUCTIONS_LENGTH + 1),
    }),
  ).toBe(false);
  expect(
    MetaLoginStatus.allows({
      ...input,
      fields: Array(MAX_META_LOGIN_FIELDS + 1).fill(input.fields[0]),
    }),
  ).toBe(false);
  expect(
    MetaLoginStatus.allows({
      ...input,
      fields: [
        {
          id: "choice",
          type: "select",
          label: "Choose",
          options: Array(MAX_META_LOGIN_OPTIONS + 1).fill({
            id: "option",
            label: "Option",
          }),
        },
      ],
    }),
  ).toBe(false);
});

test("Meta login submissions are attempt and current-step bound and bounded", () => {
  const submission = {
    version: 1,
    connectionId: "local-connection",
    generation: "opening-1",
    network: "facebook_messenger",
    attemptId: "attempt-1",
    stepToken: "step-2",
    fields: [
      { id: "identifier", value: "person@example.test" },
      { id: "verification-code", value: "123456" },
    ],
  };

  expect(MetaLoginSubmission.allows(submission)).toBe(true);
  expect(MetaLoginSubmission.allows({ ...submission, cookies: "secret" })).toBe(
    false,
  );
  expect(
    MetaLoginSubmission.allows({
      ...submission,
      fields: Array(MAX_META_LOGIN_FIELDS + 1).fill(submission.fields[0]),
    }),
  ).toBe(false);
  expect(
    MetaLoginSubmission.allows({
      ...submission,
      fields: [
        { id: "password", value: "x".repeat(MAX_META_LOGIN_VALUE_LENGTH + 1) },
      ],
    }),
  ).toBe(false);
  expect(
    MetaLoginSubmission.allows({ ...submission, network: "whatsapp" }),
  ).toBe(false);
  expect(
    MetaLoginSubmission.allows({
      ...submission,
      fields: [{ id: "password", value: "", extra: "rejected" }],
    }),
  ).toBe(false);
});

test("local source preparation IDs stay exactly lowercase 48-hex strings", () => {
  const localId = "0123456789abcdef0123456789abcdef0123456789abcdef";
  expect(LocalSourceInstanceId.assert(localId)).toBe(localId);
  expect(LocalSourceInstanceId.allows(localId.toUpperCase())).toBe(false);
  expect(LocalSourceInstanceId.allows(`${localId}\n`)).toBe(false);
  expect(LocalSourceInstanceId.allows(`${localId.slice(0, 47)}\0`)).toBe(false);
  expect(OpaqueId.assert("o".repeat(256))).toBe("o".repeat(256));
  expect(OpaqueId.allows("o".repeat(257))).toBe(false);

  const link = {
    version: 1,
    network: "whatsapp",
    connectionId: localId,
    generation: localId,
    accountId: "account-a",
    linkEpoch: localId,
  } as const;
  expect(WhatsAppPreparationLink.assert(link)).toEqual(link);
  expect(WhatsAppPreparationLink.allows({ ...link, sessionId: "stale" })).toBe(
    false,
  );
  expect(
    WhatsAppPreparationLink.allows({ ...link, network: "instagram" }),
  ).toBe(false);
});

test("local preparation scopes are strict and preserve the assignment snapshot", () => {
  const localId = "0123456789abcdef0123456789abcdef0123456789abcdef";
  const scope = {
    version: 1,
    controlOrigin: "https://control.example.test",
    actorId: "actor-a",
    installationId: "installation-a",
    registrationId: "registration-a",
    sourceLinkId: "source-link-a",
    ownerConnectionId: "owner-connection-a",
    connectionId: localId,
    network: "whatsapp",
    accountId: "account-a",
    linkEpoch: localId,
    groupId: "group-a",
    portalId: "portal-a",
    accessRevision: 0,
    ruleRevision: Number.MAX_SAFE_INTEGER,
    selectionMode: "all",
    assignmentId: "assignment-a",
    assignmentEpoch: 3,
  } as const;
  expect(LocalPaidPreparationScope.assert(scope)).toEqual(scope);
  expect(
    LocalPaidPreparationScope.allows({ ...scope, untrusted: "extra" }),
  ).toBe(false);
  expect(
    LocalPaidPreparationScope.allows({
      ...scope,
      assignmentEpoch: Number.MAX_SAFE_INTEGER + 1,
    }),
  ).toBe(false);
  expect(
    LocalPaidPreparationScope.allows({
      ...scope,
      accessRevision: Number.MAX_SAFE_INTEGER + 1,
    }),
  ).toBe(false);
  expect(
    LocalPaidPreparationScope.allows({
      ...scope,
      ruleRevision: Number.MAX_SAFE_INTEGER + 1,
    }),
  ).toBe(false);
  expect(
    LocalPaidPreparationScope.allows({
      ...scope,
      connectionId: `${localId}\n`,
    }),
  ).toBe(false);
});

test("preparation result variants require bounded windows and lossless sequences", () => {
  const localId = "0123456789abcdef0123456789abcdef0123456789abcdef";
  const scope = {
    version: 1,
    controlOrigin: "https://control.example.test",
    actorId: "actor-a",
    installationId: "installation-a",
    registrationId: "registration-a",
    sourceLinkId: "source-link-a",
    ownerConnectionId: "owner-connection-a",
    connectionId: localId,
    network: "whatsapp",
    accountId: "account-a",
    linkEpoch: localId,
    groupId: "group-a",
    portalId: "portal-a",
    accessRevision: 4,
    ruleRevision: 8,
    selectionMode: "explicit",
    assignmentId: "assignment-a",
    assignmentEpoch: 2,
  } as const;
  const envelope = {
    version: 1,
    connectionId: localId,
    generation: localId,
    scope,
    scopeId: "9223372036854775807",
    cursorSequence: "0",
  } as const;
  const window = {
    windowId: "9223372036854775807",
    afterSequence: "0",
    throughSequence: "9223372036854775807",
    count: 2,
    identityDigest: "a".repeat(64),
    selected: 1,
    deferred: 1,
  } as const;
  for (const kind of ["prepared", "replayed"] as const) {
    const result = {
      ...envelope,
      kind,
      window,
      continuation: {
        kind: "ready",
        subsetAfter: "0",
        unresolvedReceipts: false,
      },
    } as const;
    expect(LocalPaidPreparationResult.assert(result)).toEqual(result);
    expect(
      LocalPaidPreparationResult.allows({ ...result, window: undefined }),
    ).toBe(false);
    expect(
      LocalPaidPreparationResult.allows({
        ...result,
        window: { ...window, selected: 0 },
      }),
    ).toBe(false);
    expect(
      LocalPaidPreparationResult.allows({
        ...result,
        window: { ...window, count: "2" },
      }),
    ).toBe(false);
    expect(
      LocalPaidPreparationResult.allows({
        ...result,
        window: { ...window, selected: "1" },
      }),
    ).toBe(false);
    expect(
      LocalPaidPreparationResult.allows({
        ...result,
        window: { ...window, deferred: "1" },
      }),
    ).toBe(false);
    expect(
      LocalPaidPreparationResult.allows({
        ...result,
        window: { ...window, count: 1.5, selected: 1, deferred: 0.5 },
      }),
    ).toBe(false);
    expect(
      LocalPaidPreparationResult.allows({
        ...result,
        window: { ...window, count: 101, selected: 100, deferred: 1 },
      }),
    ).toBe(false);
    expect(
      LocalPaidPreparationResult.allows({
        ...result,
        window: { ...window, identityDigest: `${"a".repeat(64)}a` },
      }),
    ).toBe(false);
    expect(
      LocalPaidPreparationResult.allows({
        ...result,
        window: { ...window, identityDigest: `${"a".repeat(63)}\n` },
      }),
    ).toBe(false);
  }

  const empty = { ...envelope, kind: "empty" } as const;
  expect(LocalPaidPreparationResult.assert(empty)).toEqual(empty);
  expect(LocalPaidPreparationResult.allows({ ...empty, window })).toBe(false);
  expect(
    LocalPaidPreparationResult.allows({
      ...envelope,
      kind: "prepared",
      window: { ...window, windowId: `${window.windowId}\n` },
    }),
  ).toBe(false);
  expect(
    LocalPaidPreparationResult.allows({
      ...envelope,
      kind: "prepared",
      window: { ...window, throughSequence: `${window.throughSequence}\n` },
    }),
  ).toBe(false);
  expect(
    LocalPaidPreparationResult.allows({
      ...envelope,
      kind: "prepared",
      window: { ...window, afterSequence: "0\n" },
    }),
  ).toBe(false);
  expect(
    LocalPaidPreparationResult.allows({
      ...envelope,
      kind: "prepared",
      scopeId: `${envelope.scopeId}\n`,
      window,
    }),
  ).toBe(false);
  expect(
    LocalPaidPreparationResult.allows({
      ...envelope,
      kind: "prepared",
      cursorSequence: "9223372036854775808",
      window,
    }),
  ).toBe(false);
  expect(LocalPreparationCursor.allows("9223372036854775807")).toBe(true);
  expect(LocalPreparationCursor.allows("9223372036854775808")).toBe(false);
  expect(LocalPreparationCursor.allows("9223372036854775807\n")).toBe(false);
});
