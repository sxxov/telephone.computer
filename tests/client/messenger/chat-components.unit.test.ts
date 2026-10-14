import { expect, mock, test } from "bun:test";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { TimelineEvent } from "@common/contracts/native/read-model";
import {
  mergeChats,
  type ChatListRow,
} from "../../../packages/client/messenger/src/features/chats/merge";
import { bottomAnchor } from "../../../packages/client/messenger/src/features/conversation/anchor";
import { indexReplies } from "../../../packages/client/messenger/src/features/conversation/replies";
import { chat, connection, message } from "./read-model.support";

// React Native and FlashList do not load outside the app; the components are
// rendered to host elements by calling them, which their render-only design
// (AP-21) allows.
const source = (path: string) =>
  fileURLToPath(
    new URL(`../../../packages/client/messenger/src/${path}`, import.meta.url),
  );
const chatListFile = source("features/chats/components/ChatList.tsx");
const resolved = (specifier: string) =>
  realpathSync(Bun.resolveSync(specifier, chatListFile));
await mock.module(resolved("react-native"), () => ({
  View: "View",
  Text: "Text",
  Pressable: "Pressable",
  StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
}));
await mock.module(resolved("@shopify/flash-list"), () => ({
  FlashList: "FlashList",
}));
// Loaded by path: the root typecheck does not compile the app's TSX.
type Component = (props: r<Record<string, unknown>>) => unknown;
const { ChatList } = (await import(chatListFile)) as { ChatList: Component };
const { Timeline } = (await import(
  source("features/conversation/components/Timeline.tsx")
)) as { Timeline: Component };

type Node = { type: unknown; props: Record<string, unknown> };

function isNode(value: unknown): value is Node {
  return typeof value === "object" && value !== null && "props" in value;
}

/** Calls function components down to host elements. */
function render(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(render);
  if (!isNode(value)) return value;
  if (typeof value.type === "function")
    return render((value.type as (props: unknown) => unknown)(value.props));
  return {
    type: value.type,
    props: { ...value.props, children: render(value.props.children) },
  };
}

function nodes(value: unknown, type: string): Node[] {
  if (Array.isArray(value))
    return value.flatMap((item: unknown) => nodes(item, type));
  if (!isNode(value)) return [];
  return [
    ...(value.type === type ? [value] : []),
    ...nodes(value.props.children, type),
  ];
}

function text(value: unknown): string {
  if (typeof value === "string" || typeof value === "number")
    return String(value);
  if (Array.isArray(value)) return value.map(text).join("");
  return isNode(value) ? text(value.props.children) : "";
}

function press(value: unknown, label: string): void {
  const button = nodes(value, "Pressable").find((node: r<Node>) =>
    text(node).includes(label),
  );
  if (button === undefined) throw new Error(`No button ${label}`);
  (button.props.onPress as () => void)();
}

function list(element: unknown): Node {
  if (!isNode(element) || element.type !== "FlashList")
    throw new Error("Expected a FlashList");
  return element;
}

const rows = mergeChats([
  {
    connection: { version: 1, ...connection("whatsapp") },
    chats: [
      { ...chat("whatsapp", 1, 90), unreadCount: 3 },
      { ...chat("whatsapp", 2, 50), title: null, lastEvent: null },
      {
        ...chat("whatsapp", 3, 40),
        title: "+1 555-010-0006 ~Ben",
        titleNote: "~Ben",
      },
    ],
    more: true,
  },
]).rows;

function chatList(overrides: r<Record<string, unknown>> = {}) {
  const opened: r<ChatListRow>[] = [];
  let loads = 0;
  const element = list(
    ChatList({
      rows,
      now: Date.parse("2026-10-13T12:00:00Z"),
      hasMore: true,
      loadingMore: false,
      empty: "No chats on this phone yet.",
      header: null,
      disabled: false,
      onOpen: (row: r<ChatListRow>) => opened.push(row),
      onLoadMore: () => {
        loads += 1;
      },
      ...overrides,
    }),
  );
  return { element, opened, loads: () => loads };
}

test("the chat list shows each row and opens the one pressed", () => {
  const { element, opened } = chatList();
  expect(element.props.data).toBe(rows);
  const renderItem = element.props.renderItem as (info: unknown) => unknown;
  const first = render(renderItem({ item: rows[0], index: 0 }));
  expect(text(first)).toContain("Chat 1");
  expect(text(first)).toContain("WhatsApp");
  expect(text(first)).toContain("text 90");
  expect(nodes(first, "Pressable")[0]?.props.accessibilityLabel).toBe(
    "Chat 1, WhatsApp, 3 unread",
  );
  press(first, "Chat 1");
  expect(opened).toHaveLength(1);
  expect(opened[0]).toBe(rows[0]);
  // No title and no message yet: the conversation id and an honest preview.
  const second = render(renderItem({ item: rows[1], index: 1 }));
  expect(text(second)).toContain("chat-2");
  expect(text(second)).toContain("No messages yet");
  // A direct chat with an unsaved person: the number, then "~" and the name
  // they set, lighter (C122).
  const third = render(renderItem({ item: rows[2], index: 2 }));
  expect(text(third)).toContain("+1 555-010-0006 ~Ben");
  const note = nodes(third, "Text").find(
    (node: r<Node>) => text(node) === " ~Ben",
  );
  expect(note?.props.style).toEqual({ color: "#5b6b75", fontWeight: "400" });
  expect(nodes(third, "Pressable")[0]?.props.accessibilityLabel).toBe(
    "+1 555-010-0006 ~Ben, WhatsApp",
  );
});

test("a chat row shows its avatar beside its button, and tapping it opens the chat too", () => {
  const scroll = {
    onScrollBeginDrag: () => undefined,
    onScrollEndDrag: () => undefined,
    onMomentumScrollBegin: () => undefined,
    onMomentumScrollEnd: () => undefined,
  };
  const { element, opened } = chatList({
    avatar: (row: r<ChatListRow>) => `avatar of ${row.chatKey}`,
    scroll,
  });
  // The list's scroll events reach FlashList, so media reads wait for it to settle.
  expect(element.props.onScrollBeginDrag).toBe(scroll.onScrollBeginDrag);
  expect(element.props.onMomentumScrollEnd).toBe(scroll.onMomentumScrollEnd);
  const renderItem = element.props.renderItem as (info: unknown) => unknown;
  const row = render(renderItem({ item: rows[0], index: 0 }));
  const [avatar, button] = nodes(row, "Pressable");
  expect(text(avatar)).toBe(`avatar of ${rows[0]!.chatKey}`);
  // The avatar is not one accessible element with the button: a drawn photo keeps its own label.
  expect(avatar?.props.accessible).toBe(false);
  expect(button?.props.accessibilityLabel).toBe("Chat 1, WhatsApp, 3 unread");
  (avatar?.props.onPress as () => void)();
  expect(opened).toHaveLength(1);
  expect(opened[0]).toBe(rows[0]);
});

test("the chat list reads the next page at its end, once, and only while more remain", () => {
  const more = chatList();
  (more.element.props.onEndReached as () => void)();
  expect(more.loads()).toBe(1);
  press(render(more.element.props.ListFooterComponent), "More chats");
  expect(more.loads()).toBe(2);

  const loading = chatList({ loadingMore: true });
  expect(loading.element.props.onEndReached).toBeUndefined();
  expect(text(render(loading.element.props.ListFooterComponent))).toBe(
    "Loading more chats…",
  );

  const done = chatList({ hasMore: false, rows: [] });
  expect(done.element.props.onEndReached).toBeUndefined();
  expect(render(done.element.props.ListFooterComponent)).toBeNull();
  expect(text(render(done.element.props.ListEmptyComponent))).toBe(
    "No chats on this phone yet.",
  );
});

function timeline(
  events: readonly TimelineEvent[],
  overrides: r<Record<string, unknown>> = {},
) {
  let loads = 0;
  const element = list(
    Timeline({
      events,
      replies: indexReplies(events),
      senders: new Map(),
      ownId: "account",
      now: Date.parse("2026-10-13T12:00:00Z"),
      loading: false,
      failed: false,
      hasOlder: true,
      loadingOlder: false,
      onLoadOlder: () => {
        loads += 1;
      },
      onRetry: () => undefined,
      onVisible: () => undefined,
      footer: null,
      anchor: bottomAnchor(),
      ...overrides,
    }),
  );
  return { element, loads: () => loads };
}

test("the timeline opens at the newest message and reads older pages from the top", () => {
  const events = [
    message(1),
    message(2, { senderId: "account" }),
    message(3, { replyTo: { messageId: "message-1", partId: null } }),
    message(4, { replyTo: { messageId: "older", partId: null } }),
  ];
  const { element, loads } = timeline(events);
  expect(element.props.data).toBe(events);
  expect(element.props.maintainVisibleContentPosition).toMatchObject({
    startRenderingFromBottom: true,
  });
  (element.props.onStartReached as () => void)();
  press(render(element.props.ListHeaderComponent), "Earlier messages");
  expect(loads()).toBe(2);

  const renderItem = element.props.renderItem as (info: unknown) => unknown;
  const row = (index: number) =>
    text(render(renderItem({ item: events[index], index })));
  expect(row(0)).toContain("peer");
  expect(row(1)).not.toContain("peer");
  expect(row(2)).toContain("Reply to: text 1");
  expect(row(3)).toContain("Reply to an earlier message");
});

test("the timeline names each sender the way WhatsApp does", () => {
  const events = [
    message(1, { senderId: "lid-201000000001" }),
    message(2, { senderId: "60123456789" }),
    message(3, { senderId: "lid-201000000009" }),
    message(4, { senderId: "account" }),
    message(5, { senderId: "lid-201000000002" }),
    message(6, { senderId: "lid-201000000003" }),
  ];
  const person = (userId: string, fields: r<Record<string, string>>) => ({
    userId,
    name: null,
    businessName: null,
    pushName: null,
    phone: null,
    avatar: null,
    ...fields,
  });
  const senders = new Map([
    [
      "lid-201000000001",
      person("lid-201000000001", { name: "Aisha Rahman", pushName: "Aisha" }),
    ],
    ["60123456789", person("60123456789", { phone: "+60 12-345 6789" })],
    [
      "lid-201000000002",
      person("lid-201000000002", { pushName: "Ben", phone: "+1 555-010-0006" }),
    ],
    ["lid-201000000003", person("lid-201000000003", { pushName: "Mei" })],
  ]);
  const { element } = timeline(events, { senders });
  // Names arrive after the rows; a new map draws them again.
  expect(element.props.extraData).toBe(senders);
  const renderItem = element.props.renderItem as (info: unknown) => unknown;
  const rendered = (index: number) =>
    render(renderItem({ item: events[index], index }));
  const row = (index: number) => text(rendered(index));
  expect(row(0)).toContain("Aisha Rahman");
  expect(row(0)).not.toContain("~Aisha");
  expect(row(0)).not.toContain("lid-201000000001");
  expect(row(1)).toContain("+60 12-345 6789");
  expect(row(2)).toContain("lid-…0009");
  expect(row(2)).not.toContain("lid-201000000009");
  // The user's own messages carry no sender line.
  expect(row(3)).not.toContain("account");
  expect(row(4)).toContain("+1 555-010-0006 ~Ben");
  const note = nodes(rendered(4), "Text").find(
    (node: r<Node>) => text(node) === " ~Ben",
  );
  expect(note?.props.style).toEqual({ color: "#5b6b75", fontWeight: "400" });
  expect(row(5)).toContain("~Mei");
});

test("a message shows its attachment above its caption, and an attachment alone without its name", () => {
  const events = [
    message(1, {
      text: "The lunch place",
      media: "mxc://m1",
      mediaKind: "image",
    }),
    message(2, { text: "", media: "mxc://m2", mediaKind: "voice" }),
  ];
  const { element } = timeline(events, {
    media: (event: r<TimelineEvent>) => `media of ${event.sequence}`,
  });
  const renderItem = element.props.renderItem as (info: unknown) => unknown;
  const row = (index: number) =>
    text(render(renderItem({ item: events[index], index })));
  expect(row(0)).toContain("media of 1The lunch place");
  // The attachment's view names it; no "Voice message" text repeats it.
  expect(row(1)).toContain("media of 2");
  expect(row(1)).not.toContain("Voice message");
  // Without an attachment view, the text names it.
  const { element: plain } = timeline(events);
  const plainItem = plain.props.renderItem as (info: unknown) => unknown;
  expect(text(render(plainItem({ item: events[1], index: 1 })))).toContain(
    "Voice message",
  );
});

test("the timeline reports the newest and oldest rows on screen", () => {
  const events = [message(1), message(2), message(3)];
  const reported: string[][] = [];
  const { element } = timeline(events, {
    onVisible: (newest: string, oldest: string) =>
      reported.push([newest, oldest]),
  });
  const changed = element.props.onViewableItemsChanged as (
    info: unknown,
  ) => void;
  changed({ viewableItems: [{ item: events[1] }, { item: events[2] }] });
  changed({ viewableItems: [] });
  expect(reported).toEqual([["3", "2"]]);
});

test("the timeline stops reading at the start of the chat and offers a retry on failure", () => {
  const start = timeline([message(1)], { hasOlder: false });
  expect(start.element.props.onStartReached).toBeUndefined();
  expect(text(render(start.element.props.ListHeaderComponent))).toBe(
    "Start of this chat on this phone.",
  );
  const loading = timeline([message(1)], { loadingOlder: true });
  expect(loading.element.props.onStartReached).toBeUndefined();

  let retries = 0;
  const failed = timeline([], {
    failed: true,
    onRetry: () => {
      retries += 1;
    },
  });
  press(render(failed.element.props.ListHeaderComponent), "Try again");
  expect(retries).toBe(1);
});

test("dragging the timeline or tapping beside its buttons puts the keyboard away", () => {
  const { element } = timeline([message(1), message(2)]);
  // A drag dismisses the keyboard on both platforms; a tap no button takes
  // dismisses it, and a button tapped while typing acts on the first tap.
  expect(element.props).toMatchObject({
    keyboardDismissMode: "on-drag",
    keyboardShouldPersistTaps: "handled",
  });
});

test("the timeline hands its list and scroll events to its anchor", () => {
  const anchor = bottomAnchor();
  const { element } = timeline([message(1), message(2)], { anchor });
  // The anchor keeps the newest rows above the composer as the keyboard
  // opens (timeline-anchor.unit.test.ts).
  expect(element.props).toMatchObject({
    ref: anchor.attach,
    onScroll: anchor.onScroll,
    onLayout: anchor.onLayout,
    onContentSizeChange: anchor.onContentSizeChange,
  });
});
