import { expect, test } from "bun:test";

import {
  ChangeChatSelectionResult,
  ChatSelectionPage,
  ChatSelectionReadError,
  RegisterIngestDevice,
  RegisterIngestDeviceResult,
  RegisterChatBindingsResult,
  RegisterIngestSourceLink,
  RegisterIngestSourceLinkResult,
} from "@telephone/contracts/control";
import {
  canonicalChatKey,
  OpaqueId,
  SafeNonnegativeRevision,
} from "@telephone/contracts/source";

test("selection route results accept only their finite response shapes", () => {
  expect(RegisterChatBindingsResult.assert({ kind: "registered" })).toEqual({
    kind: "registered",
  });
  expect(
    RegisterChatBindingsResult.assert({ kind: "entitlement_required" }),
  ).toEqual({ kind: "entitlement_required" });
  expect(
    RegisterChatBindingsResult.allows({ kind: "registered", owner: "owner-a" }),
  ).toBe(false);

  expect(
    ChangeChatSelectionResult.assert({ kind: "changed", revision: 4 }),
  ).toEqual({ kind: "changed", revision: 4 });
  expect(
    ChangeChatSelectionResult.assert({ kind: "existing", revision: 4 }),
  ).toEqual({ kind: "existing", revision: 4 });
  for (const kind of [
    "not_authorized",
    "operation_conflict",
    "revision_conflict",
    "unknown_chat",
    "invalid_selection",
  ] as const) {
    expect(ChangeChatSelectionResult.assert({ kind })).toEqual({ kind });
  }
  expect(
    ChangeChatSelectionResult.allows({ kind: "changed", revision: -1 }),
  ).toBe(false);
});

test("selection pages retain long escaped chat keys and use a bounded UUID cursor", () => {
  const longChat = {
    network: "whatsapp" as const,
    accountId: '"'.repeat(256),
    realmId: '"'.repeat(256),
    conversationId: "\\".repeat(256),
  };
  const chatKey = canonicalChatKey(longChat);
  expect(chatKey.length).toBeGreaterThan(1024);
  const page = ChatSelectionPage.assert({
    mode: "all",
    revision: 7,
    access_revision: 13,
    items: [
      {
        chat_key: chatKey,
        active: 1,
        network: "whatsapp",
        account_id: longChat.accountId,
        realm_id: longChat.realmId,
        conversation_id: longChat.conversationId,
      },
    ],
    next: "123e4567-e89b-12d3-a456-426614174000",
  });
  expect(page.items[0]?.chat_key).toBe(chatKey);
  expect(page.next).toBe("123e4567-e89b-12d3-a456-426614174000");
  const item = page.items[0];
  if (item === undefined) throw new Error("Selection page item missing");
  expect(
    ChatSelectionPage.allows({
      ...page,
      items: [{ ...item, assignment_id: "leaked" }],
    }),
  ).toBe(false);
});

test("selection read errors are bounded and reject unrelated payloads", () => {
  for (const error of [
    "invalid_group",
    "invalid_page",
    "forbidden",
    "access_changed",
    "unauthorized",
  ] as const) {
    expect(ChatSelectionReadError.assert({ error })).toEqual({ error });
  }
  expect(ChatSelectionReadError.allows({ error: "database_error" })).toBe(
    false,
  );
});

test("ingest device registration binds an opaque installation and optional registration ID", () => {
  const installationId = "i".repeat(256);
  expect(RegisterIngestDevice.assert({ installationId })).toEqual({
    installationId,
  });
  expect(
    RegisterIngestDevice.assert({
      installationId,
      registrationId: "r".repeat(256),
    }),
  ).toEqual({ installationId, registrationId: "r".repeat(256) });

  expect(RegisterIngestDevice.allows({ installationId: "" })).toBe(false);
  expect(RegisterIngestDevice.allows({ installationId: "i".repeat(257) })).toBe(
    false,
  );
  expect(
    RegisterIngestDevice.allows({
      installationId: "install-a",
      registrationId: "r".repeat(257),
    }),
  ).toBe(false);
  expect(
    RegisterIngestDevice.allows({
      installationId: "install-a",
      sessionId: "stale-client-session",
    }),
  ).toBe(false);
});

test("ingest device registration results expose only registered ID or conflict", () => {
  expect(
    RegisterIngestDeviceResult.assert({
      kind: "registered",
      registrationId: "server-registration-a",
    }),
  ).toEqual({
    kind: "registered",
    registrationId: "server-registration-a",
  });
  expect(
    RegisterIngestDeviceResult.assert({ kind: "registration_conflict" }),
  ).toEqual({ kind: "registration_conflict" });
  expect(
    RegisterIngestDeviceResult.allows({
      kind: "registered",
      registrationId: "registration-a",
      userId: "owner-a",
    }),
  ).toBe(false);
  expect(RegisterIngestDeviceResult.allows({ kind: "unauthorized" })).toBe(
    false,
  );
});

test("source-link registration requests require the complete approved snapshot", () => {
  const request = {
    registrationId: "registration-a",
    localConnectionId: "0123456789abcdef0123456789abcdef0123456789abcdef",
    linkEpoch: "abcdef0123456789abcdef0123456789abcdef0123456789",
    groupId: "group-a",
    chat: {
      network: "whatsapp",
      accountId: "account-a",
      conversationId: "conversation-a",
    },
    expectedAccessRevision: 0,
    expectedRuleRevision: Number.MAX_SAFE_INTEGER,
  } as const;
  expect(RegisterIngestSourceLink.assert(request)).toEqual(request);
  expect(
    RegisterIngestSourceLink.allows({ ...request, sessionId: "stale" }),
  ).toBe(false);
  expect(
    RegisterIngestSourceLink.allows({
      ...request,
      expectedAccessRevision: Number.MAX_SAFE_INTEGER + 1,
    }),
  ).toBe(false);
  expect(
    RegisterIngestSourceLink.allows({
      ...request,
      expectedRuleRevision: Number.MAX_SAFE_INTEGER + 1,
    }),
  ).toBe(false);
  expect(
    RegisterIngestSourceLink.allows({
      ...request,
      localConnectionId: `${request.localConnectionId}\n`,
    }),
  ).toBe(false);
});

test("source-link registration results expose only complete registered identity or finite errors", () => {
  const result = {
    kind: "registered",
    ownerId: "owner-a",
    groupId: "group-a",
    chat: {
      network: "whatsapp",
      accountId: "account-a",
      conversationId: "conversation-a",
    },
    registrationId: "registration-a",
    sourceLinkId: "source-link-a",
    ownerConnectionId: "owner-connection-a",
    localConnectionId: "0123456789abcdef0123456789abcdef0123456789abcdef",
    linkEpoch: "abcdef0123456789abcdef0123456789abcdef0123456789",
    accessRevision: 4,
    ruleRevision: 8,
    selectionMode: "explicit",
    assignmentId: "assignment-a",
    assignmentEpoch: 2,
  } as const;
  expect(RegisterIngestSourceLinkResult.assert(result)).toEqual(result);
  expect(
    RegisterIngestSourceLinkResult.allows({ ...result, sessionId: "stale" }),
  ).toBe(false);
  expect(
    RegisterIngestSourceLinkResult.allows({
      ...result,
      assignmentEpoch: Number.MAX_SAFE_INTEGER + 1,
    }),
  ).toBe(false);
  expect(
    RegisterIngestSourceLinkResult.allows({
      ...result,
      accessRevision: Number.MAX_SAFE_INTEGER + 1,
    }),
  ).toBe(false);
  expect(
    RegisterIngestSourceLinkResult.allows({
      ...result,
      ruleRevision: Number.MAX_SAFE_INTEGER + 1,
    }),
  ).toBe(false);
  for (const kind of [
    "not_authorized",
    "access_changed",
    "source_link_conflict",
  ] as const) {
    expect(RegisterIngestSourceLinkResult.assert({ kind })).toEqual({ kind });
  }
  expect(RegisterIngestSourceLinkResult.allows({ kind: "registered" })).toBe(
    false,
  );
  expect(
    RegisterIngestSourceLinkResult.allows({ kind: "database_error" }),
  ).toBe(false);
});

test("source-link revisions stay safe integers and existing opaque ID bounds remain intact", () => {
  expect(SafeNonnegativeRevision.assert(Number.MAX_SAFE_INTEGER)).toBe(
    Number.MAX_SAFE_INTEGER,
  );
  expect(SafeNonnegativeRevision.allows(Number.MAX_SAFE_INTEGER + 1)).toBe(
    false,
  );
  expect(OpaqueId.assert("o".repeat(256))).toBe("o".repeat(256));
  expect(OpaqueId.allows("o".repeat(257))).toBe(false);
});
