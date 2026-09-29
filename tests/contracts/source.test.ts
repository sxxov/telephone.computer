import { expect, test } from "bun:test";

import {
  CanonicalChatRef,
  MAX_OPAQUE_ID_LENGTH,
  SourceMessageRef,
  sourceParentKey,
  sourcePartKey,
} from "../../packages/contracts/src/source";

const chat = CanonicalChatRef.assert({
  network: "whatsapp",
  accountId: "account-1",
  realmId: "realm-1",
  conversationId: "conversation-1",
});

test("source references require complete, bounded canonical identity", () => {
  expect(CanonicalChatRef.allows(chat)).toBe(true);
  expect(SourceMessageRef.allows({ chat, messageId: "message-1" })).toBe(true);
  expect(
    SourceMessageRef.allows({
      chat,
      messageId: "message-1",
      revisionId: "opaque-z9",
    }),
  ).toBe(true);

  expect(CanonicalChatRef.allows({ ...chat, accountId: "" })).toBe(false);
  expect(
    CanonicalChatRef.allows({
      ...chat,
      conversationId: "x".repeat(MAX_OPAQUE_ID_LENGTH + 1),
    }),
  ).toBe(false);
  expect(CanonicalChatRef.allows({ ...chat, network: "unknown" })).toBe(false);
  expect(CanonicalChatRef.allows({ ...chat, displayName: "same name" })).toBe(
    false,
  );
  expect(SourceMessageRef.allows({ chat, messageId: "" })).toBe(false);
  expect(
    SourceMessageRef.allows({
      chat: { ...chat, unexpected: true },
      messageId: "message-1",
    }),
  ).toBe(false);
});

test("source keys distinguish parent, absent, empty and named parts", () => {
  const parent = SourceMessageRef.assert({ chat, messageId: "message:汉字" });
  const absent = sourcePartKey(parent);
  const empty = sourcePartKey({ ...parent, partId: "" });
  const named = sourcePartKey({ ...parent, partId: "part:1" });
  expect(new Set([absent, empty, named]).size).toBe(3);
  expect(sourceParentKey(parent)).toBe(
    sourceParentKey({ ...parent, partId: "" }),
  );
  expect(sourcePartKey({ ...parent, revisionId: "edit-9" })).toBe(absent);
  expect(
    sourcePartKey({ ...parent, chat: { ...chat, accountId: "account-2" } }),
  ).not.toBe(absent);
  expect(
    sourcePartKey({ ...parent, chat: { ...chat, realmId: "realm-2" } }),
  ).not.toBe(absent);
  expect(
    sourcePartKey({ ...parent, chat: { ...chat, network: "instagram" } }),
  ).not.toBe(absent);
});
