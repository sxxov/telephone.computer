import { expect, test } from "bun:test";
import { nameOfEmail } from "../../../packages/client/messenger/src/features/chats/identity";
import { chatTabs } from "../../../packages/client/messenger/src/features/chats/tabs";
import { feature, rowsOf, chatWith } from "./chats.support";
import {
  createElement,
  env,
  everyNode,
  mount,
  nodes,
  styleOf,
  text,
  draw,
  useThemeKind,
  type Node,
} from "./ui.support";

/** The page under the chats, and the raised colour of their container (§0 R-1). */
const page = () => env.theme.color.surface.screen.base;
const raised = () => env.theme.color.surface.screen.raised;

// Chats takes M3's large top app bar on Android (ui.md 3.12, DR-13): the large
// title under the toolbar's row collapses into the toolbar as the chats
// scroll, the Space tabs stay pinned under it, and the bar turns
// surfaceContainer once the chats run beneath it. iOS keeps the system's own.

const ChatsLayout = await feature(
  "chats/components/ChatsLayout.tsx",
  "ChatsLayout",
);
const ChatList = await feature("chats/components/ChatList.tsx", "ChatList");

type Title = {
  onScroll: (event: unknown) => void;
  inset: number;
} | null;

/** The Chats frame, mounted, with what it handed the list. */
function chats(overrides: r<Record<string, unknown>> = {}) {
  const seen: { title?: Title } = {};
  const props = (more: r<Record<string, unknown>>) => ({
    account: { name: nameOfEmail("aisha.rahman@example.com"), seed: "user-1" },
    tabs: chatTabs(9, [], {}),
    selected: "all",
    onSelect: () => undefined,
    onNewGroup: () => undefined,
    onSettings: () => undefined,
    onCompose: () => undefined,
    searchBar: createElement("View", { testID: "search-bar" }),
    searching: false,
    results: createElement("View", { testID: "results" }),
    notices: createElement("View", { testID: "notices" }),
    list: (_header: unknown, title: r<Title>) => {
      seen.title = title;
      return createElement("View", { testID: "list" });
    },
    ...overrides,
    ...more,
  });
  const shown = mount(ChatsLayout, props({}));
  shown.flush();
  return {
    shown,
    seen,
    update: (more: r<Record<string, unknown>>) => {
      shown.update(props(more));
      shown.flush();
    },
  };
}

/** The options the screen gave the native top app bar (the last declaration wins). */
function bar(tree: unknown): Record<string, unknown> {
  const declared = nodes(tree, "Stack.Screen").map(
    (node) => node.props.options as Record<string, unknown>,
  );
  return Object.assign({}, ...declared) as Record<string, unknown>;
}

/** The header drawn over the top of the list: the large title and the pinned tabs. */
function header(tree: unknown): Node {
  const found = nodes(tree, "Animated.View").find(
    (node) => styleOf(node).position === "absolute",
  );
  if (found === undefined) throw new Error("No large title header");
  return found;
}

/** Lays a view out at this height, as the system would. */
function layOut(node: r<Node>, height: number) {
  (node.props.onLayout as (event: unknown) => void)({
    nativeEvent: { layout: { height } },
  });
}

const scrolled = (y: number) => ({ nativeEvent: { contentOffset: { y } } });

test("on Android Chats opens with the large title under the top app bar, the toolbar shows no small title, and the bar is the page's colour", () => {
  useThemeKind("android");
  const { shown, seen, update } = chats();
  const top = header(shown.tree);
  const title = nodes(top, "Text").find((node) => text(node) === "Chats");
  // headlineMedium, the large top app bar's title (ui.md 1.10), and the screen's heading.
  expect(styleOf(title!)).toMatchObject({ fontSize: 28, lineHeight: 36 });
  expect(title?.props.accessibilityRole).toBe("header");
  // The Space tabs are pinned under it, in the same header.
  expect(
    everyNode(top).some((node) => node.props.accessibilityRole === "tablist"),
  ).toBe(true);
  expect(styleOf(top).backgroundColor).toBe(page());
  expect(bar(shown.tree)).toMatchObject({
    headerTitle: "",
    headerStyle: { backgroundColor: page() },
  });
  // The list starts below the header and hands its scroll events to the title.
  layOut(top, 112);
  update({});
  expect(seen.title?.inset).toBe(112);
});

test("on Android the large title moves up with the chats and collapses into the toolbar, which turns the raised colour of the chats' container as they run under it", () => {
  useThemeKind("android");
  const { shown, seen, update } = chats();
  const top = header(shown.tree);
  layOut(nodes(top, "View")[0]!, 56);
  layOut(top, 112);
  update({});
  expect(seen.title?.inset).toBe(112);
  // The header moves up by as much as the list, until the title is gone under the toolbar.
  const translate = (tree: unknown) =>
    (styleOf(header(tree)).transform as { translateY: unknown }[])[0]
      ?.translateY as {
      interpolation: { inputRange: number[]; outputRange: number[] };
      current: number;
    };
  expect(translate(shown.tree).interpolation).toMatchObject({
    inputRange: [0, 56],
    outputRange: [0, -56],
    extrapolate: "clamp",
  });
  seen.title?.onScroll(scrolled(30));
  update({});
  expect(translate(shown.tree).current).toBe(-30);
  expect(bar(shown.tree).headerTitle).toBe("");
  // Past the title's height the small title is the toolbar's, and the bar and header are raised (§0 R-1).
  seen.title?.onScroll(scrolled(200));
  update({});
  expect(translate(shown.tree).current).toBe(-56);
  expect(bar(shown.tree)).toMatchObject({
    headerTitle: "Chats",
    headerStyle: { backgroundColor: raised() },
  });
  expect(styleOf(header(shown.tree)).backgroundColor).toBe(raised());
  // The collapsed large title is hidden from a screen reader: the toolbar says it.
  expect(nodes(header(shown.tree), "View")[0]?.props.accessible).toBe(false);
  // Scrolling back opens it again.
  seen.title?.onScroll(scrolled(10));
  update({});
  expect(bar(shown.tree)).toMatchObject({
    headerTitle: "",
    headerStyle: { backgroundColor: page() },
  });
});

test("on Android the title collapses at its laid-out height, which grows with the font size, and in dark mode the bar turns #1C1C1C", () => {
  useThemeKind("android-dark");
  const { shown, seen, update } = chats();
  layOut(nodes(header(shown.tree), "View")[0]!, 92);
  update({});
  seen.title?.onScroll(scrolled(80));
  update({});
  expect(bar(shown.tree).headerTitle).toBe("");
  expect(styleOf(header(shown.tree)).backgroundColor).toBe(page());
  seen.title?.onScroll(scrolled(92));
  update({});
  expect(bar(shown.tree)).toMatchObject({
    headerTitle: "Chats",
    headerStyle: { backgroundColor: raised() },
  });
});

test("on Android a search that opens over a collapsed title brings it back open when it closes, and its results take the page colour", () => {
  useThemeKind("android");
  const { shown, seen, update } = chats();
  seen.title?.onScroll(scrolled(400));
  update({});
  expect(bar(shown.tree).headerTitle).toBe("Chats");
  env.native.motion.length = 0;
  update({ searching: true });
  expect(bar(shown.tree)).toMatchObject({
    headerStyle: { backgroundColor: page() },
  });
  expect(nodes(shown.tree, "Animated.View")).toHaveLength(0);
  update({ searching: false });
  expect(env.native.motion).toContain("set 0");
  expect(bar(shown.tree)).toMatchObject({
    headerTitle: "",
    headerStyle: { backgroundColor: page() },
  });
});

test("on iOS Chats draws no title of its own: the system's large title is the route's, and the list takes no title", () => {
  useThemeKind("ios");
  env.native.motion.length = 0;
  const { shown, seen } = chats();
  expect(
    nodes(shown.tree, "Animated.View").filter(
      (node) => styleOf(node).position === "absolute",
    ),
  ).toHaveLength(0);
  expect(nodes(shown.tree, "Stack.Screen")).toHaveLength(0);
  expect(seen.title).toBeNull();
  expect(env.native.motion).toEqual([]);
});

function chatList(largeTitle: unknown) {
  const tree = draw(ChatList, {
    rows: rowsOf([chatWith(1, 10)]),
    now: 0,
    hasMore: false,
    loadingMore: false,
    empty: "No chats on this phone yet.",
    reading: null,
    onRetry: () => undefined,
    viewKey: "all",
    header: null,
    disabled: false,
    onOpen: () => undefined,
    onLoadMore: () => undefined,
    bottomInset: 24,
    largeTitle,
  });
  return nodes(tree, "FlashList")[0]!;
}

test("under a large title the chat list starts its first row 8 dp below the header and hands the title its scroll events", () => {
  useThemeKind("android");
  const offsets: unknown[] = [];
  const list = chatList({
    onScroll: (event: unknown) => offsets.push(event),
    inset: 112,
  });
  expect(list.props.contentContainerStyle).toEqual({
    paddingTop: 120,
    paddingBottom: 24,
  });
  expect(list.props.scrollEventThrottle).toBe(16);
  (list.props.onScroll as (event: unknown) => void)(scrolled(5));
  expect(offsets).toEqual([scrolled(5)]);
  // Without one, nothing changes.
  const plain = chatList(null);
  expect(plain.props.onScroll).toBeUndefined();
  expect(plain.props.contentContainerStyle).toEqual({
    paddingTop: 8,
    paddingBottom: 24,
  });
});
