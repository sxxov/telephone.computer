import { expect, test } from "bun:test";

import {
  ChangeChatSelectionResult,
  ChatSelectionPage,
  ChatSelectionReadError,
  RegisterIngestDevice,
  RegisterIngestDeviceResult,
  RegisterChatBindingsResult,
} from "@telephone/contracts/control";
import { canonicalChatKey } from "@telephone/contracts/source";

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
