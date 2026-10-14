import { expect, test } from "bun:test";
import type { ChatSummary } from "@common/contracts/native/read-model";
import {
  messageText,
  timeLabel,
  unreadLabel,
} from "../../../packages/client/messenger/src/features/chats/format";
import {
  mergeChats,
  type ChatListRow,
  type ConnectionChats,
} from "../../../packages/client/messenger/src/features/chats/merge";
import { indexReplies } from "../../../packages/client/messenger/src/features/conversation/replies";
import { chat, chatKeyOf, connection, message } from "./read-model.support";

const whatsapp = connection("whatsapp");
const instagram = connection("instagram");

function streamOf(
  network: "whatsapp" | "instagram",
  chats: readonly r<ChatSummary>[],
  more = false,
): ConnectionChats {
  return {
    connection: {
      version: 1,
      ...(network === "whatsapp" ? whatsapp : instagram),
    },
    chats,
    more,
  };
}

const keys = (rows: readonly r<ChatListRow>[]) =>
  rows.map((row: r<ChatListRow>) => row.chatKey);

test("chats from every connection interleave by newest message, each keeping its own order", () => {
  const merged = mergeChats([
    streamOf("whatsapp", [
      chat("whatsapp", 1, 90),
      chat("whatsapp", 2, 50),
      chat("whatsapp", 3, null),
    ]),
    streamOf("instagram", [chat("instagram", 4, 70), chat("instagram", 5, 10)]),
  ]);
  expect(keys(merged.rows)).toEqual([1, 4, 2, 5, 3].map(chatKeyOf));
  expect(merged.waiting).toEqual([]);
  const first = merged.rows[0];
  expect(first?.chat).toEqual({
    network: "whatsapp",
    accountId: "account",
    conversationId: "chat-1",
  });
  expect(first?.account.connection.connectionId).toBe(whatsapp.connectionId);
  expect(first?.accountLabel).toBeNull();
});

test("the list stops where a connection with more pages runs out, and names it", () => {
  const whatsappPage = [chat("whatsapp", 1, 90), chat("whatsapp", 2, 60)];
  const instagramChats = [chat("instagram", 3, 80), chat("instagram", 4, 20)];
  const waiting = mergeChats([
    streamOf("whatsapp", whatsappPage, true),
    streamOf("instagram", instagramChats),
  ]);
  // WhatsApp's next page could hold a chat newer than Instagram's 20.
  expect(keys(waiting.rows)).toEqual([1, 3, 2].map(chatKeyOf));
  expect(waiting.waiting).toEqual([0]);

  const loaded = mergeChats([
    streamOf("whatsapp", [...whatsappPage, chat("whatsapp", 5, 30)]),
    streamOf("instagram", instagramChats),
  ]);
  expect(keys(loaded.rows)).toEqual([1, 3, 2, 5, 4].map(chatKeyOf));
  expect(loaded.waiting).toEqual([]);
});

test("a connection still reading its first page holds the list back; a failed one does not", () => {
  const read = streamOf("whatsapp", [chat("whatsapp", 1, 90)]);
  expect(mergeChats([read, streamOf("instagram", [], true)])).toEqual({
    rows: [],
    waiting: [1],
  });
  expect(keys(mergeChats([read, streamOf("instagram", [])]).rows)).toEqual([
    chatKeyOf(1),
  ]);
});

test("a network with chats from several accounts shows each row's account", () => {
  const other = { ...chat("whatsapp", 2, 40), accountId: "second" };
  const rows = mergeChats([
    streamOf("whatsapp", [chat("whatsapp", 1, 50), other]),
    streamOf("instagram", [chat("instagram", 3, 45)]),
  ]).rows;
  expect(rows.map((row: r<ChatListRow>) => row.accountLabel)).toEqual([
    "account",
    null,
    "second",
  ]);
  expect(rows[2]?.account.accountId).toBe("second");
});

test("explicit reply links resolve within loaded messages and are never inferred", () => {
  const target = message(1);
  const [first, second] = [
    message(2, { messageId: "album", partId: "a" }),
    message(3, { messageId: "album", partId: "b" }),
  ];
  const toTarget = message(4, {
    replyTo: { messageId: target.messageId, partId: null },
  });
  const toPart = message(5, { replyTo: { messageId: "album", partId: "b" } });
  const again = message(8, {
    replyTo: { messageId: target.messageId, partId: null },
  });
  const index = indexReplies([
    target,
    first,
    second,
    toTarget,
    toPart,
    message(6, { replyTo: { messageId: "album", partId: null } }),
    message(7, { replyTo: { messageId: "not-loaded", partId: null } }),
    again,
    message(9, {
      messageId: "self",
      replyTo: { messageId: "self", partId: null },
    }),
  ]);

  expect(index.targetOf.get("4")).toBe(target);
  expect(index.targetOf.get("5")).toBe(second);
  // Several parts and none without a part id: the target stays unresolved.
  expect(index.targetOf.has("6")).toBe(false);
  expect(index.targetOf.has("7")).toBe(false);
  expect(index.targetOf.has("9")).toBe(false);
  expect(index.repliesTo.get("1")).toEqual([toTarget, again]);
  expect(index.repliesTo.get("3")).toEqual([toPart]);
});

test("rows label removed messages, attachments, unread caps and send times", () => {
  expect(messageText(message(1, { removed: true, text: "" }))).toBe(
    "Message removed",
  );
  expect(messageText(message(1, { text: "", media: "mxc://m" }))).toBe(
    "Attachment",
  );
  // A media-only message is named by what its attachment is (M3d).
  for (const [kind, label] of [
    ["image", "Photo"],
    ["voice", "Voice message"],
    ["video", "Video"],
    ["sticker", "Sticker"],
    ["file", "File"],
  ] as const)
    expect(
      messageText(message(1, { text: "", media: "mxc://m", mediaKind: kind })),
    ).toBe(label);
  expect(messageText(message(1, { text: "hi 你好" }))).toBe("hi 你好");
  expect(unreadLabel(3)).toBe("3");
  expect(unreadLabel(100)).toBe("99+");
  const now = new Date(2026, 9, 13, 18, 0).getTime();
  expect(timeLabel(new Date(2026, 9, 13, 9, 5).toISOString(), now)).toBe(
    "09:05",
  );
  expect(timeLabel(new Date(2026, 9, 3, 9, 5).toISOString(), now)).toBe(
    "3 Oct",
  );
  expect(timeLabel(new Date(2025, 0, 2).toISOString(), now)).toBe("2 Jan 2025");
  expect(timeLabel("not a time", now)).toBe("");
});
