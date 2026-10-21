import { expect, test } from "bun:test";
import type { ChatSummary } from "@common/contracts/native/read-model";
import { mergeChats } from "../../../packages/client/messenger/src/features/chats/merge";
import type { ChatListRow } from "../../../packages/client/messenger/src/features/chats/merge";
import { chatRowData } from "../../../packages/client/messenger/src/features/chats/row";
import { formatTimeOrDay } from "../../../packages/client/messenger/src/lib/format";
import { chat, connection, message } from "./read-model.support";

// What a chat row shows of a chat (ui.md 3.1): the kit's ChatRow draws it;
// this pins the words, the note, the sender, the counts and what a screen
// reader says, on both platforms alike.

const NOW = Date.parse("2026-10-12T12:00:00Z");

function rowsOf(chats: readonly r<ChatSummary>[]): readonly ChatListRow[] {
  const whatsapp = { version: 1 as const, ...connection("whatsapp") };
  return mergeChats([{ connection: whatsapp, chats, more: false }])
    .rows as readonly ChatListRow[];
}

const one = (fields: r<Partial<ChatSummary>>, index = 1): ChatListRow =>
  rowsOf([{ ...chat("whatsapp", index, 30), ...fields }])[0]!;

test("a direct chat: its name, its newest message and when it came, the unread count, a person's avatar with its network", () => {
  const mum = one({ title: "Mum", unreadCount: 2 });
  const sent = mum.summary.lastEvent!.sentAt;
  expect(chatRowData(mum, NOW)).toEqual({
    title: "Mum",
    preview: mum.summary.lastEvent!.text,
    time: formatTimeOrDay(sent, { now: NOW }),
    unread: 2,
    avatar: {
      name: "Mum",
      seed: mum.summary.chatKey,
      badge: "whatsapp",
      kind: "person",
    },
    accessibilityLabel: `Mum, WhatsApp, 2 unread, ${mum.summary.lastEvent!.text}, ${formatTimeOrDay(sent, { now: NOW })}`,
  });
});

test("a group chat takes the group's avatar, and its preview starts with who sent the newest message; the person's own does not", () => {
  const tans = one({
    title: "Tan family",
    kind: "group",
    lastSender: "Wei Jie",
    lastEvent: message(30, { text: "明天几点到？" }),
  });
  const data = chatRowData(tans, NOW);
  expect(data.avatar.kind).toBe("group");
  expect(data.sender).toBe("Wei Jie");
  expect(data.preview).toBe("明天几点到？");
  expect(data.accessibilityLabel).toContain("Wei Jie: 明天几点到？");
  const own = one({
    title: "Office",
    kind: "group",
    lastSender: null,
    lastEvent: message(70, { senderId: "account", text: "On my way" }),
  });
  expect(chatRowData(own, NOW).sender).toBeUndefined();
  expect(chatRowData(own, NOW).preview).toBe("On my way");
});

test("the row names the account when a network has several, and keeps a direct chat's lighter note apart from the name", () => {
  const chosen = one({
    title: "+1 555-010-0006 ~Ben",
    titleNote: "~Ben",
    accountId: "ben-phone",
  });
  const labelled = { ...chosen, accountLabel: "+60 12-345 6789" };
  const data = chatRowData(labelled, NOW);
  expect(data.title).toBe("+1 555-010-0006");
  expect(data.note).toBe("~Ben · +60 12-345 6789");
  expect(data.accessibilityLabel).toStartWith(
    "+1 555-010-0006 ~Ben, WhatsApp, +60 12-345 6789",
  );
  expect(chatRowData(one({ title: "Mum" }), NOW).note).toBeUndefined();
});

test("a chat with no title shows its id, and one with no message an honest preview and no time", () => {
  const empty = one({ title: null, lastEvent: null }, 2);
  const data = chatRowData(empty, NOW);
  expect(data.title).toBe("chat-2");
  expect(data.preview).toBe("No messages yet");
  expect(data.time).toBeUndefined();
  expect(data.unread).toBe(0);
  expect(data.accessibilityLabel).toBe("chat-2, WhatsApp");
});
