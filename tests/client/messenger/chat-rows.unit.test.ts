import { expect, test } from "bun:test";
import type { Profile } from "@common/contracts/native/read-model";
import {
  lastSenderReads,
  lastSenders,
  previewSender,
  type LastSenders,
} from "../../../packages/client/messenger/src/features/chats/preview";
import { chatWith, feature, rowsOf } from "./chats.support";
import { message } from "./read-model.support";
import {
  decorations,
  draw,
  nodes,
  pressable,
  styleOf,
  text,
  touchHeight,
  useThemeKind,
  type Node,
} from "./ui.support";

const ChatRow = await feature("chats/components/ChatRow.tsx", "ChatRow");
const ChatList = await feature("chats/components/ChatList.tsx", "ChatList");

const NOW = Date.parse("2026-10-13T12:00:00Z");
const noop = () => undefined;

function person(userId: string, fields: r<Partial<Profile>> = {}): Profile {
  return {
    userId,
    name: null,
    businessName: null,
    pushName: null,
    phone: null,
    avatar: null,
    ...fields,
  };
}

/** A direct chat and a group chat, the group's newest message from Wei Jie. */
const [mum, tans] = rowsOf([
  chatWith(1, 90, {
    title: "Mum",
    unreadCount: 2,
    lastEvent: message(90, { senderId: "mum", text: "Jom makan tonight?" }),
  }),
  chatWith(2, 80, {
    title: "Tan family",
    unreadCount: 5,
    lastEvent: message(80, { senderId: "wei-jie", text: "明天几点到？" }),
  }),
]);

function row(
  chosen: typeof mum,
  props: r<Record<string, unknown>> = {},
): unknown {
  return draw(ChatRow, {
    row: chosen,
    now: NOW,
    disabled: false,
    onOpen: noop,
    avatar: null,
    sender: null,
    accessory: null,
    ...props,
  });
}

/** The row's text, after the avatar's initials: the name, the time and the preview. */
function lines(tree: unknown): Node[] {
  return nodes(tree, "Text").slice(1);
}

test("an iOS row is 76 pt: a 52 pt avatar with its network, a bold name, the time, the preview and the unread count, divided by a hairline from the text", () => {
  useThemeKind("ios-glass");
  const tree = row(tans);
  const button = pressable(tree, "Tan family, WhatsApp, 5 unread");
  expect(styleOf(button)).toMatchObject({
    minHeight: 76,
    flexDirection: "row",
    paddingHorizontal: 16,
  });
  expect(touchHeight(button)).toBeGreaterThanOrEqual(44);
  const [name, time, preview] = lines(tree);
  expect(text(name)).toBe("Tan family");
  expect(styleOf(name!)).toMatchObject({ fontSize: 17, fontWeight: "600" });
  expect(text(time)).toBe("1 Oct");
  expect(styleOf(time!).color).toBe("#0B6F78");
  expect(text(preview)).toContain("明天几点到？");
  expect(styleOf(preview!)).toMatchObject({
    fontSize: 15,
    color: "rgba(60,60,67,0.75)",
  });
  // The unread count is the regular badge: a tint pill with white numerals.
  const badge = nodes(tree, "View").find(
    (node) =>
      styleOf(node).backgroundColor === "#0B6F78" &&
      styleOf(node).height === 22,
  );
  expect(text(badge)).toBe("5");
  // The avatar: 52 pt, decoration, with the network badge past its corner.
  const avatar = nodes(tree, "View").find(
    (node) => styleOf(node).width === 52 && styleOf(node).height === 52,
  );
  expect(avatar?.props.accessible).toBe(false);
  expect(nodes(tree, "Lucide:MessageCircle")).toHaveLength(1);
  // The separator starts under the text, at 80 pt.
  const separator = nodes(tree, "View").find(
    (node) =>
      styleOf(node).position === "absolute" && styleOf(node).height === 1,
  );
  expect(styleOf(separator!)).toMatchObject({
    left: 80,
    right: 0,
    bottom: 0,
    backgroundColor: "rgba(60,60,67,0.18)",
  });
  expect(decorations(tree)).toEqual([]);
});

test("a read row's time is quiet, and an unread row's is tinted", () => {
  useThemeKind("ios-glass");
  const [read] = rowsOf([chatWith(1, 90, { unreadCount: 0 })]);
  const quiet = lines(row(read))[1];
  expect(styleOf(quiet!).color).toBe("rgba(60,60,67,0.75)");
  // No count, no badge.
  expect(
    nodes(row(read), "View").filter((node) => styleOf(node).height === 22),
  ).toHaveLength(0);
  expect(styleOf(lines(row(mum))[1]!).color).toBe("#0B6F78");
});

test("an Android row has no divider, a 16 pt gap after the avatar, and an unread row reads stronger", () => {
  useThemeKind("android");
  const tree = row(mum);
  const button = pressable(tree, "Mum, WhatsApp, 2 unread");
  expect(styleOf(button)).toMatchObject({
    minHeight: 76,
    gap: 16,
    alignItems: "center",
  });
  expect(
    nodes(tree, "View").filter(
      (node) =>
        styleOf(node).position === "absolute" && styleOf(node).height === 1,
    ),
  ).toHaveLength(0);
  const [name, time, preview] = lines(tree);
  expect(styleOf(name!)).toMatchObject({ fontSize: 16, lineHeight: 24 });
  expect(styleOf(time!)).toMatchObject({
    fontSize: 12,
    fontWeight: "600",
    color: "#006971",
  });
  expect(styleOf(preview!)).toMatchObject({ fontSize: 14, color: "#171D1E" });
  const [read] = rowsOf([chatWith(1, 90, { unreadCount: 0 })]);
  expect(styleOf(lines(row(read))[2]!).color).toBe("#3F484A");
  expect(decorations(tree)).toEqual([]);
});

test("the row names the account when a network has several, and keeps a direct chat's lighter note", () => {
  useThemeKind("ios-glass");
  const [chosen] = rowsOf([
    chatWith(3, 40, {
      title: "+1 555-010-0006 ~Ben",
      titleNote: "~Ben",
      accountId: "ben-phone",
    }),
  ]);
  const labelled = { ...chosen!, accountLabel: "+60 12-345 6789" };
  const tree = row(labelled);
  expect(
    pressable(tree, "+1 555-010-0006 ~Ben, WhatsApp, +60 12-345 6789"),
  ).toBeDefined();
  const name = lines(tree)[0];
  expect(text(name)).toBe("+1 555-010-0006 ~Ben · +60 12-345 6789");
  // The name line holds the name and, nested in it, the lighter parts.
  const notes = nodes(name, "Text").slice(1);
  expect(notes.map(text)).toEqual([" ~Ben", " · +60 12-345 6789"]);
  expect(styleOf(notes[0]!)).toMatchObject({
    fontWeight: "400",
    color: "rgba(60,60,67,0.75)",
  });
});

test("a chat with no title shows its id, and one with no message an honest preview", () => {
  useThemeKind("ios-glass");
  const [empty] = rowsOf([chatWith(2, 50, { title: null, lastEvent: null })]);
  const tree = row(empty);
  expect(text(lines(tree)[0])).toBe("chat-2");
  expect(text(lines(tree)[1])).toBe("");
  expect(text(lines(tree)[2])).toBe("No messages yet");
  expect(pressable(tree, "chat-2, WhatsApp")).toBeDefined();
});

test("the row opens its chat, takes its avatar with a photo from the list, and shows an accessory under it", () => {
  useThemeKind("ios-glass");
  const opened: unknown[] = [];
  const tree = row(mum, {
    onOpen: (chosen: unknown) => opened.push(chosen),
    avatar: { type: "View", props: { testID: "photo-avatar" } },
    accessory: { type: "View", props: { testID: "toggle" } },
  });
  (pressable(tree, "Mum, WhatsApp, 2 unread").props.onPress as () => void)();
  expect(opened).toEqual([mum]);
  const ids = nodes(tree, "View").map((node) => node.props.testID);
  expect(ids).toContain("photo-avatar");
  expect(ids).toContain("toggle");
  // Without a photo avatar the row draws the initials itself.
  expect(text(row(mum))).toContain("M");
  // A disabled row (a paid group's chat chooser) opens nothing.
  const disabled = pressable(
    row(mum, { disabled: true }),
    "Mum, WhatsApp, 2 unread",
  );
  expect(disabled.props.disabled).toBe(true);
});

test("a group chat's preview starts with who sent the newest message; a direct chat's does not", () => {
  useThemeKind("ios-glass");
  const senders: LastSenders = lastSenders(lastSenderReads([mum!, tans!]), [
    {
      data: [
        person("mum", { name: "Mum" }),
        person("wei-jie", { name: "Wei Jie", pushName: "WJ" }),
      ],
      isPlaceholderData: false,
    },
  ]);
  expect(previewSender(tans!, senders)).toBe("Wei Jie");
  // A direct chat is titled by the other person, who sent the message.
  expect(previewSender(mum!, senders)).toBeNull();
  const tree = row(tans, { sender: "Wei Jie" });
  const [, , preview] = lines(tree);
  const [, lead] = nodes(preview, "Text");
  expect(text(lead)).toBe("Wei Jie: ");
  expect(styleOf(lead!).color).toBe("#000000");
  expect(text(preview)).toBe("Wei Jie: 明天几点到？");
  expect(text(lines(row(mum))[2])).toBe("Jom makan tonight?");
});

test("the sender prefix waits for the profile, skips the user's own messages, and names a sender by the WhatsApp rule", () => {
  const [own, unknownGroup, byNumber] = rowsOf([
    chatWith(1, 90, {
      title: "Tan family",
      lastEvent: message(90, { senderId: "account" }),
    }),
    chatWith(2, 80, {
      title: "Office",
      lastEvent: message(80, { senderId: "hafiz" }),
    }),
    chatWith(3, 70, {
      title: "Book club",
      lastEvent: message(70, { senderId: "stranger" }),
    }),
  ]);
  const reads = lastSenderReads([own!, unknownGroup!, byNumber!]);
  // One read for the connection, the user's own message left out, ids sorted.
  expect(reads.map((read) => read.refs)).toEqual([["hafiz", "stranger"]]);
  // Nothing read yet: no prefix, whatever the chat is.
  expect(previewSender(unknownGroup!, null)).toBeNull();
  // Profiles kept from an earlier set while this one is read do not answer for it.
  const stale = lastSenders(reads, [
    { data: [person("hafiz", { name: "Hafiz" })], isPlaceholderData: true },
  ]);
  expect(previewSender(unknownGroup!, stale)).toBe("Hafiz");
  expect(previewSender(byNumber!, stale)).toBeNull();
  // Once read, a sender with no profile is shown by number or short id.
  const read = lastSenders(reads, [
    {
      data: [
        person("hafiz", { name: "Hafiz" }),
        person("stranger", { phone: "+60 12-345 6789", pushName: "Sam" }),
      ],
      isPlaceholderData: false,
    },
  ]);
  expect(previewSender(unknownGroup!, read)).toBe("Hafiz");
  expect(previewSender(byNumber!, read)).toBe("+60 12-345 6789");
  expect(previewSender(own!, read)).toBeNull();
  const missing = lastSenders(reads, [{ data: [], isPlaceholderData: false }]);
  expect(previewSender(byNumber!, missing)).toBe("stranger");
});

function list(props: r<Record<string, unknown>> = {}) {
  const loads: string[] = [];
  const tree = draw(ChatList, {
    rows: [mum, tans],
    now: NOW,
    hasMore: true,
    loadingMore: false,
    empty: "No chats on this phone yet.",
    header: null,
    disabled: false,
    onOpen: noop,
    onLoadMore: () => loads.push("more"),
    ...props,
  });
  const [element] = nodes(tree, "FlashList");
  if (element === undefined) throw new Error("Expected a FlashList");
  return { element, loads, tree };
}

test("the list shows each chat full width, reads the next page at its end once, and offers a button for assistive technology", () => {
  useThemeKind("ios-glass");
  const { element, loads } = list();
  expect(element.props.data).toEqual([mum, tans]);
  const renderItem = element.props.renderItem as (info: unknown) => unknown;
  const first = draw((() => renderItem({ item: mum, index: 0 })) as never, {});
  expect(text(first)).toContain("Mum");
  (element.props.onEndReached as () => void)();
  expect(loads).toEqual(["more"]);
  const footer = draw((() => element.props.ListFooterComponent) as never, {});
  (pressable(footer, "More chats").props.onPress as () => void)();
  expect(loads).toEqual(["more", "more"]);
  expect(element.props.ItemSeparatorComponent).toBeUndefined();
});

test("the list keeps the last row clear of the home indicator and Android rows apart by space", () => {
  useThemeKind("ios-glass");
  expect(list({ bottomInset: 34 }).element.props.contentContainerStyle).toEqual(
    { paddingBottom: 34 },
  );
  useThemeKind("android");
  const gap = list().element.props.ItemSeparatorComponent as () => unknown;
  expect(styleOf(draw(gap as never, {}) as Node)).toMatchObject({ height: 4 });
});

test("a list at its end stops reading and says what is empty; one still loading says so", () => {
  useThemeKind("ios-glass");
  const done = list({ hasMore: false, rows: [] });
  expect(done.element.props.onEndReached).toBeUndefined();
  expect(
    draw((() => done.element.props.ListFooterComponent) as never, {}),
  ).toBeNull();
  expect(
    text(draw((() => done.element.props.ListEmptyComponent) as never, {})),
  ).toBe("No chats on this phone yet.");
  const loading = list({ loadingMore: true });
  expect(loading.element.props.onEndReached).toBeUndefined();
  expect(loading.element.props.ListEmptyComponent).toBeNull();
  expect(
    text(draw((() => loading.element.props.ListFooterComponent) as never, {})),
  ).toBe("Loading more chats…");
});

test("the list hands its scroll events to the list, so photo reads wait for it to settle", () => {
  useThemeKind("ios-glass");
  const scroll = {
    onScrollBeginDrag: noop,
    onScrollEndDrag: noop,
    onMomentumScrollBegin: noop,
    onMomentumScrollEnd: noop,
  };
  const { element } = list({ scroll });
  expect(element.props.onScrollBeginDrag).toBe(scroll.onScrollBeginDrag);
  expect(element.props.onMomentumScrollEnd).toBe(scroll.onMomentumScrollEnd);
});
