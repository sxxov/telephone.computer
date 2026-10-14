import { expect, test } from "bun:test";

import {
  LocalEventPage,
  LocalRecentEventPage,
  LocalRecentSequence,
  LinkedAccountPage,
  MetaLoginStatus,
  MetaLoginSubmission,
  MAX_LOCAL_PAGE_EVENTS,
  MAX_LOCAL_TEXT_LENGTH,
  MAX_META_LOGIN_FIELDS,
  MAX_META_LOGIN_INSTRUCTIONS_LENGTH,
  MAX_META_LOGIN_OPTIONS,
  MAX_META_LOGIN_VALUE_LENGTH,
  WhatsAppLoginStatus,
  WhatsAppPhoneNumber,
} from "@common/contracts/connector";
import {
  LocalSourceInstanceId,
  OpaqueId,
  SourceMessageRef,
} from "@common/contracts/source";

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

/** Connector events are validated as members of an event page. */
function allowsEvent(event: unknown): boolean {
  return LocalEventPage.allows({
    version: 1,
    connectionId: "local-connection",
    generation: "opening-1",
    events: [event],
  });
}

test("local event pages accept bounded source identity without Matrix IDs", () => {
  expect(allowsEvent(message)).toBe(true);
  expect(
    allowsEvent({
      ...message,
      observedAt: "2026-09-28T08:00:01Z",
    }),
  ).toBe(true);
  expect(allowsEvent({ ...message, observedAt: "unknown" })).toBe(false);
  expect(
    LocalEventPage.allows({
      version: 1,
      connectionId: "local-connection",
      generation: "opening-1",
      events: [message],
      next: "1",
    }),
  ).toBe(true);
  expect(allowsEvent({ ...message, matrixRoomId: "!room" })).toBe(false);
  expect(
    allowsEvent({
      ...message,
      source: { ...message.source, chat: { ...chat, accountId: "" } },
    }),
  ).toBe(false);
  expect(allowsEvent({ ...message, sequence: "01" })).toBe(false);
  expect(allowsEvent({ ...message, version: 2 })).toBe(false);
  expect(allowsEvent({ ...message, eventId: "" })).toBe(false);
  expect(
    allowsEvent({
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
    allowsEvent({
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
  expect(allowsEvent(message)).toBe(true);
  expect(
    allowsEvent({
      ...message,
      sourceTimestamp: "2026-09-28T08:00:00.123456789Z",
      originalMessageAt: "2026-09-28T08:00:00.123456789Z",
    }),
  ).toBe(true);
  expect(
    allowsEvent({
      ...message,
      sourceTimestamp: "2026-09-28T08:00:00.12Z",
      originalMessageAt: "2026-09-28T08:00:00.12Z",
    }),
  ).toBe(true);

  for (const originalMessageAt of ["", null]) {
    expect(allowsEvent({ ...message, originalMessageAt })).toBe(false);
  }
  expect(
    allowsEvent({
      ...message,
      originalMessageAt: "2026-09-28T08:00:00+00:00",
    }),
  ).toBe(false);
  expect(
    allowsEvent({
      ...message,
      sourceTimestamp: "2026-09-28T08:00:00.123456789Z",
      originalMessageAt: "2026-09-28T08:00:00.123456788Z",
    }),
  ).toBe(false);
  expect(
    allowsEvent({
      ...message,
      source: {
        ...message.source,
        chat: { ...chat, network: "instagram" },
      },
      originalMessageAt: message.sourceTimestamp,
    }),
  ).toBe(false);
  expect(
    allowsEvent({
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
  expect(allowsEvent(change)).toBe(true);
  expect(
    allowsEvent({
      ...change,
      observedAt: "2026-09-28T08:00:01Z",
    }),
  ).toBe(true);
  expect(allowsEvent({ ...change, observedAt: "unknown" })).toBe(false);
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

  expect(allowsEvent(deletion)).toBe(true);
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
    allowsEvent({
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

test("local source instance IDs stay exactly lowercase 48-hex strings", () => {
  const localId = "0123456789abcdef0123456789abcdef0123456789abcdef";
  expect(LocalSourceInstanceId.assert(localId)).toBe(localId);
  expect(LocalSourceInstanceId.allows(localId.toUpperCase())).toBe(false);
  expect(LocalSourceInstanceId.allows(`${localId}\n`)).toBe(false);
  expect(LocalSourceInstanceId.allows(`${localId.slice(0, 47)}\0`)).toBe(false);
  expect(OpaqueId.assert("o".repeat(256))).toBe("o".repeat(256));
  expect(OpaqueId.allows("o".repeat(257))).toBe(false);
});
