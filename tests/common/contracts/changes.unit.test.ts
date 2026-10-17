import {
  ChangeKind,
  ChangesPage,
  ChangesResult,
} from "@common/contracts/http/changes";
import { CHANGE_PAGE_DEFAULT, CHANGE_PAGE_MAX } from "@common/contracts/limits";
import { parseResponse } from "@common/contracts/parse-response";
import { type } from "arktype";
import { expect, test } from "bun:test";

test("a change feed request carries only a cursor and a bounded page size", () => {
  expect(ChangesPage({})).toEqual({ limit: CHANGE_PAGE_DEFAULT });
  expect(ChangesPage({ after: "0", limit: "1" })).toEqual({
    after: 0,
    limit: 1,
  });
  expect(ChangesPage({ after: "9007199254740991" })).toEqual({
    after: Number.MAX_SAFE_INTEGER,
    limit: CHANGE_PAGE_DEFAULT,
  });
  for (const input of [
    { after: "" },
    { after: "-1" },
    { after: "01" },
    { after: "1.5" },
    { after: "9007199254740992" },
    { after: "abc" },
    { limit: "0" },
    { limit: String(CHANGE_PAGE_MAX + 1) },
    { limit: "2.5" },
    { after: "1", userId: "other-user" },
  ])
    expect(ChangesPage(input)).toBeInstanceOf(type.errors);
});

test("a change feed page reads entries of kinds a newer server adds, and an unknown answer as unsupported", () => {
  const page = {
    kind: "changes",
    items: [
      { kind: "group_chats", groupId: "group-1" },
      { kind: "device_revoked", deviceId: "device-1" },
      { kind: "chat_memories", chatKey: "b".repeat(64) },
      { kind: "group_memories", groupId: "group-1" },
      { kind: "chat_renamed", chatKey: "a".repeat(64) },
    ],
    cursor: "12",
    more: true,
    added: "ignored",
  };
  // Undeclared keys pass through untyped (target §8), so the parsed page is compared as data.
  const parsed: unknown = parseResponse(ChangesResult, page);
  expect(parsed).toEqual({
    kind: "changes",
    items: [
      { kind: "group_chats", groupId: "group-1" },
      { kind: "device_revoked", deviceId: "device-1" },
      { kind: "chat_memories", chatKey: "b".repeat(64) },
      { kind: "group_memories", groupId: "group-1" },
      { kind: "chat_renamed", chatKey: "a".repeat(64) },
    ],
    cursor: "12",
    more: true,
    added: "ignored",
  });
  expect(parseResponse(ChangesResult, { kind: "reset", cursor: "0" })).toEqual({
    kind: "reset",
    cursor: "0",
  });
  expect(parseResponse(ChangesResult, { kind: "rewound" })).toEqual({
    kind: "unsupported",
  });
  for (const invalid of [
    { kind: "reset", cursor: "-1" },
    { ...page, cursor: "01" },
    { ...page, items: [{ kind: "Group Chats", groupId: "group-1" }] },
    { ...page, items: [{ kind: "group_chats", groupId: "" }] },
    // A chat is named by its key: a title, or a key of another length, is not one.
    { ...page, items: [{ kind: "chat_memories", chatKey: "Family chat" }] },
    { ...page, items: [{ kind: "chat_memories", chatKey: "b".repeat(63) }] },
    { ...page, more: "no" },
  ])
    expect(parseResponse(ChangesResult, invalid)).toBeInstanceOf(type.errors);
  for (const kind of [
    "group_chats",
    "group_entitlement",
    "group_usage",
    "group_members",
    "device_revoked",
    "chat_memories",
    "group_memories",
  ])
    expect(ChangeKind.allows(kind)).toBe(true);
  expect(ChangeKind.allows("chat_renamed")).toBe(false);
});
