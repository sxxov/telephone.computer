import { expect, test } from "bun:test";
import type { TimelineEvent } from "@common/contracts/native/read-model";
import { bottomAnchor } from "../../../packages/client/messenger/src/features/conversation/anchor";
import { timelineRows } from "../../../packages/client/messenger/src/features/conversation/bubbles";
import {
  call,
  draw,
  env,
  glyphs,
  labelled,
  loadSource,
  nodes,
  styleOf,
  text,
  useThemeKind,
  type Node,
} from "./conversation.support";
import { createElement } from "./ui.support";
import { message } from "./read-model.support";

const Timeline = await loadSource(
  "features/conversation/components/Timeline.tsx",
  "Timeline",
);
const ConversationHeader = await loadSource(
  "features/conversation/components/ConversationHeader.tsx",
  "ConversationHeader",
);

// The conversation's timeline list and its header (ui.md 3.2).

const NOW = Date.parse(message(5).sentAt);

function timeline(
  events: readonly TimelineEvent[],
  overrides: r<Record<string, unknown>> = {},
) {
  let loads = 0;
  useThemeKind("ios-glass");
  const rows = timelineRows(events, "account", NOW, null);
  const element = draw(Timeline, {
    rows,
    loading: false,
    failed: false,
    hasOlder: true,
    loadingOlder: false,
    onLoadOlder: () => {
      loads += 1;
    },
    onRetry: () => undefined,
    onVisible: () => undefined,
    renderMessage: (row: r<{ event: TimelineEvent }>) =>
      createElement("View", { testID: `row-${row.event.sequence}` }),
    extraData: undefined,
    footer: null,
    anchor: bottomAnchor(),
    inset: { top: 134, bottom: 100 },
    ...overrides,
  }) as Node;
  return { element, rows, loads: () => loads };
}

const list = (element: r<Node>): Node => {
  if (element.type !== "FlashList") throw new Error("Expected a FlashList");
  return element as Node;
};

function press(value: unknown, label: string): void {
  const button = nodes(value, "Pressable").find((node: r<Node>) =>
    text(node).includes(label),
  );
  if (button === undefined) throw new Error(`No button ${label}`);
  call(button, "onPress");
}

test("the timeline opens at the newest message and reads older pages from the top", () => {
  const events = [message(1), message(2), message(3)];
  const { element, rows, loads } = timeline(events);
  expect(list(element).props.data).toBe(rows);
  expect(list(element).props.maintainVisibleContentPosition).toMatchObject({
    startRenderingFromBottom: true,
  });
  call(list(element), "onStartReached");
  press(
    draw(() => list(element).props.ListHeaderComponent, {}),
    "Earlier messages",
  );
  expect(loads()).toBe(2);
});

test("the timeline draws a day label for a day row and the screen's bubble for a message row", () => {
  const events = [message(1), message(2)];
  const { element, rows } = timeline(events);
  const renderItem = list(element).props.renderItem as (
    info: unknown,
  ) => unknown;
  const day = draw(() => renderItem({ item: rows[0], index: 0 }) as never, {});
  expect(text(day)).toBe("Today");
  expect(nodes(day, "Text")[0]?.props.accessibilityRole).toBe("header");
  const first = draw(
    () => renderItem({ item: rows[1], index: 1 }) as never,
    {},
  );
  expect(
    nodes(first, "View").some((node) => node.props.testID === "row-1"),
  ).toBe(true);
  const getItemType = list(element).props.getItemType as (
    item: unknown,
  ) => string;
  expect(rows.map((row) => getItemType(row))).toEqual(["day", "text", "text"]);
  const withPhoto = timelineRows(
    [message(1, { media: "m", mediaKind: "image" })],
    "account",
    NOW,
    null,
  );
  expect(withPhoto.map((row) => getItemType(row))).toEqual(["day", "media"]);
  expect(list(element).props.keyExtractor).toBeDefined();
  expect(
    rows.map((row) =>
      (list(element).props.keyExtractor as (r: unknown) => string)(row),
    ),
  ).toEqual(["day-1", "1", "2"]);
});

test("the timeline's content starts below the floating header and ends above the floating composer, with the screen's sides", () => {
  const { element } = timeline([message(1)]);
  expect(list(element).props.contentContainerStyle).toEqual({
    paddingTop: 134,
    paddingBottom: 100,
    paddingHorizontal: 16,
  });
});

test("the timeline reports the newest and oldest messages on screen, not day labels", () => {
  const events = [message(1), message(2), message(3)];
  const reported: string[][] = [];
  const { element, rows } = timeline(events, {
    onVisible: (newest: string, oldest: string) =>
      reported.push([newest, oldest]),
  });
  const changed = list(element).props.onViewableItemsChanged as (
    info: unknown,
  ) => void;
  // [day, 1, 2, 3]: the day row is not a message.
  changed({
    viewableItems: [{ item: rows[0] }, { item: rows[2] }, { item: rows[3] }],
  });
  changed({ viewableItems: [{ item: rows[0] }] });
  changed({ viewableItems: [] });
  expect(reported).toEqual([["3", "2"]]);
});

test("the timeline stops reading at the start of the chat and offers a retry on failure", () => {
  const header = (props: r<Record<string, unknown>>) =>
    draw(
      () =>
        list(timeline([message(1)], props).element).props.ListHeaderComponent,
      {},
    );
  expect(text(header({ hasOlder: false }))).toBe(
    "Start of this chat on this phone.",
  );
  expect(text(header({ hasOlder: false, rows: [] }))).toBe(
    "No messages in this chat on this phone.",
  );
  expect(text(header({ loading: true }))).toBe("Loading messages…");
  expect(
    list(timeline([message(1)], { loadingOlder: true }).element).props
      .onStartReached,
  ).toBeUndefined();
  expect(
    list(timeline([message(1)], { hasOlder: false }).element).props
      .onStartReached,
  ).toBeUndefined();
  let retries = 0;
  const failed = draw(
    () =>
      list(
        timeline([], {
          failed: true,
          onRetry: () => {
            retries += 1;
          },
        }).element,
      ).props.ListHeaderComponent,
    {},
  );
  press(failed, "Try again");
  expect(retries).toBe(1);
});

test("dragging the timeline puts the keyboard away, and it hands its list and scroll events to its anchor", () => {
  const anchor = bottomAnchor();
  const scroll = {
    onScrollBeginDrag: () => undefined,
    onScrollEndDrag: () => undefined,
    onMomentumScrollBegin: () => undefined,
    onMomentumScrollEnd: () => undefined,
  };
  const { element } = timeline([message(1)], { anchor, scroll });
  expect(list(element).props).toMatchObject({
    keyboardDismissMode: "on-drag",
    keyboardShouldPersistTaps: "handled",
    ref: anchor.attach,
    onScroll: anchor.onScroll,
    onLayout: anchor.onLayout,
    onContentSizeChange: anchor.onContentSizeChange,
    // Media reads wait for the list to settle.
    onScrollBeginDrag: scroll.onScrollBeginDrag,
    onMomentumScrollEnd: scroll.onMomentumScrollEnd,
  });
});

const chat = {
  title: "Tan family",
  network: "whatsapp",
  memberCount: 6,
  image: {
    state: { kind: "ready", uri: "file:///cache/tan-family.jpg" },
    uri: "file:///cache/tan-family.jpg",
    drawn: false,
    attempt: 0,
    onLoad: () => undefined,
    onError: () => undefined,
  },
  seed: "chat-1",
};

function header(overrides: r<Record<string, unknown>> = {}) {
  const calls: string[] = [];
  const tree = draw(ConversationHeader, {
    chat,
    onBack: () => calls.push("back"),
    onOpenSettings: () => calls.push("settings"),
    onSearch: () => calls.push("search"),
    ...overrides,
  });
  return { tree, calls };
}

test("the iOS header has a glass back button, the avatar above a title capsule that opens settings, and a search button", () => {
  useThemeKind("ios-glass");
  const { tree, calls } = header();
  const back = labelled(tree, "Back to chats")[0]!;
  const search = labelled(tree, "Search this chat")[0]!;
  call(back, "onPress");
  call(search, "onPress");
  const title = labelled(tree, "Tan family, 6 members. Open chat settings")[0]!;
  call(title, "onPress");
  expect(calls).toEqual(["back", "search", "settings"]);
  // The 36 pt avatar above a capsule holding the name, the network badge and the member count.
  expect(
    nodes(title, "View").some(
      (node) => styleOf(node).width === 36 && styleOf(node).height === 36,
    ),
  ).toBe(true);
  expect(text(title)).toContain("Tan family");
  expect(text(title)).toContain("6 members");
  expect(labelled(title, "WhatsApp")).toHaveLength(1);
  expect(
    styleOf(nodes(title, "View").find((node) => styleOf(node).height === 28)!)
      .flexDirection,
  ).toBe("row");
  // The chat's avatar photo goes over its initials.
  expect(nodes(title, "Image")[0]?.props.source).toEqual({
    uri: "file:///cache/tan-family.jpg",
  });
  // There is no menu button.
  expect(glyphs(tree)).toEqual(["ChevronLeft", "Search", "MessageCircle"]);
});

test("the header's fade reaches below the title capsule, and a chat that is not known yet shows only Back", () => {
  useThemeKind("ios-glass");
  const { tree } = header();
  const fade = nodes(tree, "View").find(
    (node) => node.props.pointerEvents === "none" && styleOf(node).top === 0,
  );
  expect(styleOf(fade!).height).toBe(env.insets.top + 82);
  const unknown = header({ chat: null }).tree;
  expect(glyphs(unknown)).toEqual(["ChevronLeft"]);
  expect(labelled(unknown, "Search this chat")).toHaveLength(0);
});

test("without a member count the title names only the chat, and one member is singular", () => {
  useThemeKind("ios-glass");
  const { tree } = header({ chat: { ...chat, memberCount: null } });
  expect(labelled(tree, "Tan family. Open chat settings")).toHaveLength(1);
  expect(text(tree)).not.toContain("member");
  const one = header({ chat: { ...chat, memberCount: 1 } }).tree;
  expect(text(one)).toContain("1 member");
  expect(text(one)).not.toContain("1 members");
});

test("the Android header is a flat top app bar with the same controls and the network and members under the name", () => {
  useThemeKind("android");
  const { tree, calls } = header();
  const title = labelled(tree, "Tan family, 6 members. Open chat settings")[0]!;
  expect(text(title)).toBe("TFTan familyWhatsApp · 6 members");
  call(title, "onPress");
  call(labelled(tree, "Back to chats")[0]!, "onPress");
  call(labelled(tree, "Search this chat")[0]!, "onPress");
  expect(calls).toEqual(["settings", "back", "search"]);
  // No glass capsule: a tonal bar.
  expect(nodes(tree, "GlassView")).toHaveLength(0);
});
