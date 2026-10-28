import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { TimelineEvent } from "@common/contracts/native/read-model";
import { ICONS } from "../../../packages/client/messenger/src/ui/icons";
import { COMPOSER } from "../../../packages/client/messenger/src/ui/theme/composer";
import { scrollEdge } from "./ui-native-modules.support";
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
import { createElement, logos, mount } from "./ui.support";
import { message } from "./read-model.support";
import { fakeTimers } from "./timers.support";
import { onAndroid, onIos, provide } from "./native-conversation.support";

const Timeline = await loadSource(
  "features/conversation/components/Timeline.tsx",
  "Timeline",
);
const ChatScrollContext = (await loadSource(
  "ui/domain/conversation/ChatScrollView.tsx",
  "ChatScrollContext",
)) as unknown as object;
const BarUnderContext = (await loadSource(
  "ui/domain/conversation/barUnder.ts",
  "BarUnderContext",
)) as unknown as object;
const ChatScrollView = await loadSource(
  "ui/domain/conversation/ChatScrollView.tsx",
  "ChatScrollView",
);
const FloatingLayer = await loadSource(
  "ui/domain/conversation/Floating.tsx",
  "FloatingLayer",
);
const useFloatingLayout = (await loadSource(
  "features/conversation/floating.ts",
  "useFloatingLayout",
)) as unknown as (draft: string) => unknown;
const useLeaving = (await loadSource(
  "features/conversation/leaving.ts",
  "useLeaving",
)) as unknown as (
  present: boolean,
  holdable: boolean,
  timers: ReturnType<typeof fakeTimers>,
) => boolean;
const shapeArt =
  await import("../../../packages/client/messenger/src/ui/identity/shape/shapeArt");
const ConversationHeader = await loadSource(
  "features/conversation/components/ConversationHeader.tsx",
  "ConversationHeader",
);

// The conversation's timeline list and its header (ui.md 3.2).

const NOW = Date.parse(message(5).sentAt);

function timeline(
  events: readonly TimelineEvent[],
  overrides: r<Record<string, unknown>> = {},
  kind: "ios-glass" | "android" = "ios-glass",
) {
  let loads = 0;
  useThemeKind(kind);
  const rows = timelineRows(events, "account", NOW, null);
  const props = {
    rows,
    ready: true,
    skeletonAfter: 100,
    group: null,
    rise: 0,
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
    keyboardOffset: 26,
    ...overrides,
  };
  const element = draw(Timeline, props) as Node;
  return { element, rows, props, loads: () => loads };
}

/** The scroll view's settings the timeline provides (the keyboard's offset, the inset callback, the strip's room), wherever it sits in the tree. */
function scrollContext(value: unknown): Node | undefined {
  if (Array.isArray(value)) {
    for (const part of value) {
      const found = scrollContext(part);
      if (found !== undefined) return found;
    }
    return undefined;
  }
  if (value === null || typeof value !== "object") return undefined;
  const node = value as Node;
  const provided = node.props?.value as Record<string, unknown> | undefined;
  if (
    provided !== undefined &&
    typeof provided === "object" &&
    "onInsetChange" in provided
  )
    return node;
  return scrollContext(node.props?.children);
}

/** The FlashList the timeline drew, whatever is around it (the keyboard's context, Android's gesture area). */
const list = (element: r<Node>): Node => {
  const found = nodes(element, "FlashList")[0];
  if (found === undefined) throw new Error("Expected a FlashList");
  return found;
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

test("the list's content gets the home indicator's height as well, which iOS's scroll to its end would not reach: held over the reply sheet (AD1-32) and at rest above the composer (AD4-11)", () => {
  const events = [message(1), message(2)];
  const lift = { key: "k", index: 2, above: 300 };
  const style = (kind: "ios-glass" | "android", given: unknown) =>
    list(timeline(events, { lift: given }, kind).element).props
      .contentContainerStyle;
  // The scroll view's own clamp is the content and its contentInset, not the adjusted inset the home indicator adds.
  expect(style("ios-glass", lift)).toEqual({ paddingBottom: 100 + 34 });
  expect(style("ios-glass", null)).toEqual({ paddingBottom: 100 + 34 });
  // Android has no automatic inset.
  expect(style("android", lift)).toEqual({ paddingBottom: 100 });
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
  const { element, rows } = timeline([message(1)]);
  // The list pads its end by the composer and, on iOS, the home indicator's room, which the scroll to its end does not reach (AD4-11); the start and the sides are the kit's rows' own.
  expect(list(element).props.contentContainerStyle).toEqual({
    paddingBottom: 100 + 34,
  });
  const start = draw(() => list(element).props.ListHeaderComponent, {});
  expect(
    nodes(start, "View").some((node) => styleOf(node).paddingTop === 134),
  ).toBe(true);
  const renderItem = list(element).props.renderItem as (
    info: unknown,
  ) => unknown;
  for (const [index, row] of rows.entries()) {
    const drawn = draw(() => renderItem({ item: row, index }) as never, {});
    expect(
      nodes(drawn, "View").some(
        (node) => styleOf(node).paddingHorizontal === env.theme.spacing[4],
      ),
    ).toBe(true);
  }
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
  // The first page is read under the list's skeleton (`ready`), never under a line of words that the list then replaces; reading older pages above is a line of its own (OWN-6).
  expect(text(header({ ready: false }))).not.toContain("Loading messages");
  expect(text(header({ loadingOlder: true }))).toBe(
    "Loading earlier messages…",
  );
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

test("dragging the timeline follows the finger with the keyboard, and it hands its list and scroll events to its anchor", () => {
  const anchor = bottomAnchor();
  const scroll = {
    onScrollBeginDrag: () => undefined,
    onScrollEndDrag: () => undefined,
    onMomentumScrollBegin: () => undefined,
    onMomentumScrollEnd: () => undefined,
  };
  const { element } = timeline([message(1)], { anchor, scroll });
  expect(list(element).props).toMatchObject({
    keyboardDismissMode: "interactive",
    keyboardShouldPersistTaps: "handled",
    // The list's scroll view is the one that follows the keyboard.
    renderScrollComponent: ChatScrollView,
    ref: anchor.attach,
    onScroll: anchor.onScroll,
    onLayout: anchor.onLayout,
    onContentSizeChange: anchor.onContentSizeChange,
    // Media reads wait for the list to settle.
    onScrollBeginDrag: scroll.onScrollBeginDrag,
    onMomentumScrollEnd: scroll.onMomentumScrollEnd,
  });
});

test("the timeline hands each scroll event to its anchor and tells the conversation's bar how far it has scrolled (Android's bar steps to its scrolled tone, AD4-19)", () => {
  const seen: string[] = [];
  const real = bottomAnchor();
  const anchor = {
    ...real,
    onScroll: (event: r<{ nativeEvent: { contentOffset: { y: number } } }>) =>
      seen.push(`anchor ${String(event.nativeEvent.contentOffset.y)}`),
  };
  provide(BarUnderContext, {
    under: false,
    report: (offset: number) => seen.push(`bar ${String(offset)}`),
  });
  const { element } = timeline([message(1)], { anchor });
  call(list(element), "onScroll", {
    nativeEvent: { contentOffset: { y: 240 } },
  });
  expect(seen).toEqual(["anchor 240", "bar 240"]);
  provide(BarUnderContext, { under: false, report: () => undefined });
});

test("the timeline's scroll view is keyboard-controller's chat scroll view, lifting with the keyboard by the offset the timeline gave it", () => {
  useThemeKind("ios-glass");
  const insets: number[] = [];
  provide(ChatScrollContext, {
    offset: 26,
    onInsetChange: (inset: r<{ bottom: number }>) => insets.push(inset.bottom),
  });
  const given = { contentContainerStyle: { paddingBottom: 100 } };
  const [view] = nodes(draw(ChatScrollView, given), "KeyboardChatScrollView");
  // FlashList's own props go through; the keyboard's settings are added.
  expect(view?.props).toMatchObject({
    ...given,
    keyboardLiftBehavior: "always",
    offset: 26,
  });
  call(view!, "onContentInsetChange", { bottom: 300 });
  expect(insets).toEqual([300]);
});

test("the timeline hands its anchor the padding the keyboard adds, and not the home indicator's room, which the content's own padding carries (AD5-12)", () => {
  env.insets.bottom = 34;
  const seen: string[] = [];
  const real = bottomAnchor();
  const anchor = {
    ...real,
    setAutomatic: (bottom: number) => seen.push(`automatic ${String(bottom)}`),
    setPadding: (bottom: number) => seen.push(`padding ${String(bottom)}`),
  };
  const { props } = timeline([message(1)], { anchor });
  const shown = mount(Timeline, props);
  shown.flush();
  const context = scrollContext(shown.tree);
  expect(context?.props.value).toMatchObject({ offset: 26 });
  (
    context?.props.value as {
      onInsetChange: (inset: r<{ bottom: number }>) => void;
    }
  ).onInsetChange({ bottom: 291 });
  // The end the list rests at (React Native's) is the end the anchor knows: the room iOS adds is in the content's padding already.
  expect(seen).toEqual(["padding 291"]);
  shown.unmount();
  seen.length = 0;
  onAndroid();
  const android = timeline([message(1)], { anchor }, "android");
  const mounted = mount(Timeline, android.props);
  mounted.flush();
  expect(seen).toEqual([]);
  mounted.unmount();
  onIos();
});

test("a list whose data is in at its first frame is drawn at once: no skeleton, no wait for its rows (a chat opened again)", () => {
  const { props } = timeline([message(1), message(2)]);
  const mounted = mount(Timeline, props);
  mounted.flush();
  const views = nodes(mounted.tree, "Animated.View");
  // The list's own layer only, shown and touchable at the first frame; the skeleton layer was never drawn.
  expect(views).toHaveLength(1);
  expect(views[0]?.props.pointerEvents).toBe("auto");
  mounted.unmount();
});

test("a list whose data is not in when it mounts shows nothing, and is touchable once it is; an empty chat is shown at once", () => {
  const shown = (overrides: r<Record<string, unknown>>) => {
    const mounted = mount(Timeline, timeline([message(1)], overrides).props);
    mounted.flush();
    const pointer = nodes(mounted.tree, "Animated.View")[0]?.props
      .pointerEvents;
    mounted.unmount();
    return pointer;
  };
  expect(shown({ ready: false })).toBe("none");
  expect(shown({})).toBe("auto");
  const empty = mount(Timeline, timeline([]).props);
  empty.flush();
  expect(nodes(empty.tree, "Animated.View")[0]?.props.pointerEvents).toBe(
    "auto",
  );
  empty.unmount();
});

test("on Android the timeline sits in a gesture area that drags the keyboard down with the finger; iOS does it itself", () => {
  onAndroid();
  const { element } = timeline([message(1)], {}, "android");
  const [area] = nodes(element, "KeyboardGestureArea");
  expect(area?.props).toMatchObject({
    interpolator: "ios",
    style: { flex: 1 },
  });
  expect(nodes(element, "FlashList")).toHaveLength(1);
  onIos();
  useThemeKind("ios-glass");
  expect(nodes(timeline([message(1)]).element, "KeyboardGestureArea")).toEqual(
    [],
  );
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
};

function header(overrides: r<Record<string, unknown>> = {}) {
  const calls: string[] = [];
  const tree = draw(ConversationHeader, {
    chat,
    onOpenSettings: () => calls.push("settings"),
    onSearch: () => calls.push("search"),
    ...overrides,
  });
  return { tree, calls };
}

/** The title view the header gave the native bar: drawn as the bar draws it, from the route's options. */
function titleView(tree: unknown): unknown {
  const [screen] = nodes(tree, "Stack.Screen");
  const options = screen?.props.options as {
    headerTitle: (props: unknown) => unknown;
  };
  return draw(() => options.headerTitle({ children: "Chat" }) as never, {});
}

/** The bar items declared at one side of the native bar. */
function barButtons(tree: unknown, placement: string): Node[] {
  return nodes(
    nodes(tree, "Stack.Toolbar").find(
      (node) => node.props.placement === placement,
    ),
    "Stack.Toolbar.Button",
  );
}

test("the bar's title is the kit's chat title with the avatar, the name, the network badge and the member count, and it opens chat settings, on both platforms", () => {
  for (const kind of ["ios-glass", "android"] as const) {
    useThemeKind(kind);
    const { tree, calls } = header();
    const title = titleView(tree);
    const button = labelled(
      title,
      "Tan family, 6 members. Open chat settings",
    )[0]!;
    call(button, "onPress");
    expect(calls).toEqual(["settings"]);
    expect(text(button)).toContain("Tan family");
    expect(text(button)).toContain("6 members");
    // The network badge is the app's real logo (C137), not a glyph, and the header draws no glass.
    expect(logos(title)).toEqual(["whatsapp"]);
    expect(glyphs(title)).toEqual([]);
    expect(nodes(tree, "GlassView")).toHaveLength(0);
    // The chat's avatar photo goes over its initials.
    expect(nodes(button, "Image")[0]?.props.source).toEqual({
      uri: "file:///cache/tan-family.jpg",
    });
  }
});

test("a photo of the chat's avatar that fails to draw asks the chat's image to be read again", () => {
  useThemeKind("ios-glass");
  let failed = 0;
  const { tree } = header({
    chat: {
      ...chat,
      image: {
        ...chat.image,
        onError: () => {
          failed += 1;
        },
      },
    },
  });
  call(nodes(titleView(tree), "Image")[0]!, "onError");
  expect(failed).toBe(1);
});

test("Search in this chat is a bar button at the trailing side, with its symbol and label, and there is no menu", () => {
  useThemeKind("ios-glass");
  const { tree, calls } = header();
  const [search] = barButtons(tree, "right");
  expect(search?.props).toMatchObject({
    icon: ICONS.search.ios,
    accessibilityLabel: "Search this chat",
  });
  call(search!, "onPress");
  expect(calls).toEqual(["search"]);
  expect(barButtons(tree, "right")).toHaveLength(1);
  expect(nodes(tree, "Stack.Toolbar.Menu")).toHaveLength(0);
  expect(barButtons(tree, "left")).toHaveLength(0);
});

test("a chat that is not known yet sets no title view and no Search: the route's own title shows", () => {
  useThemeKind("ios-glass");
  const { tree } = header({ chat: null });
  expect(nodes(tree, "Stack.Screen")).toHaveLength(0);
  expect(nodes(tree, "Stack.Toolbar")).toHaveLength(0);
});

test("without a member count the title names only the chat, and one member is singular", () => {
  useThemeKind("ios-glass");
  const none = titleView(header({ chat: { ...chat, memberCount: null } }).tree);
  expect(labelled(none, "Tan family. Open chat settings")).toHaveLength(1);
  expect(text(none)).not.toContain("member");
  const one = titleView(header({ chat: { ...chat, memberCount: 1 } }).tree);
  expect(text(one)).toContain("1 member");
  expect(text(one)).not.toContain("1 members");
});

test("on Android the title has the same parts, and Search is drawn from its Material Symbol", async () => {
  useThemeKind("android");
  env.system.os = "android";
  try {
    const title = titleView(header().tree);
    const button = labelled(
      title,
      "Tan family, 6 members. Open chat settings",
    )[0]!;
    expect(text(button)).toBe("Tan family6 members");
    expect(logos(title)).toEqual(["whatsapp"]);
    // The bar button waits for its image, then carries it.
    const shown = mount(ConversationHeader, {
      chat,
      onOpenSettings: () => undefined,
      onSearch: () => undefined,
    });
    shown.flush();
    await new Promise<void>((done) => setTimeout(done, 0));
    shown.flush();
    expect(barButtons(shown.tree, "right")[0]?.props).toMatchObject({
      accessibilityLabel: "Search this chat",
      icon: { uri: expect.stringContaining(ICONS.search.android) },
    });
    shown.unmount();
  } finally {
    env.system.os = "ios";
  }
});

test("a chat that is being found (opened by a link before its list row is read) has its title in its own geometry: a plate and a name placeholder, the network it is on, no word in the name's place and nothing to press (V7)", () => {
  useThemeKind("ios-glass");
  const found = header({ chat: null, finding: "whatsapp" });
  const title = titleView(found.tree);
  expect(labelled(title, "Opening chat")).toHaveLength(1);
  // No word for the name, no members, and no button: the title opens nothing until the chat is known.
  expect(text(title)).toBe("");
  expect(nodes(title, "Pressable")).toHaveLength(0);
  expect(logos(title)).toEqual(["whatsapp"]);
  // Search is the bar's from the first frame (the route has the chat's id), so the title's capsule between the buttons does not
  // resize when the chat is found; the route's own title stands only when nothing is being found.
  const [search] = barButtons(found.tree, "right");
  expect(search?.props).toMatchObject({
    accessibilityLabel: "Search this chat",
  });
  call(search!, "onPress");
  expect(found.calls).toEqual(["search"]);
  expect(nodes(header({ chat: null }).tree, "Stack.Screen")).toHaveLength(0);
});

const messenger = (path: string) =>
  readFileSync(
    fileURLToPath(
      new URL(`../../../packages/client/messenger/${path}`, import.meta.url),
    ),
    "utf8",
  );

test("the conversation's header is declared once: the route asks for the bar, and the screen never hides it", () => {
  const screen = messenger(
    "src/features/conversation/screens/ConversationScreen.tsx",
  );
  expect(screen).not.toContain("headerShown");
  // The keyboard is keyboard-controller's (its provider is the app layout's): nothing pads for it by hand.
  expect(screen).not.toContain("KeyboardAvoidingView");
  expect(screen).not.toContain("paddingTop: 128");
  const layout = messenger("app/_layout.tsx");
  const route = layout.slice(layout.indexOf('name="chats/[chatKey]"'));
  expect(route.slice(0, route.indexOf("/>"))).toMatch(
    /title: "Chat", \.\.\.bar\.standard/,
  );
  // Nothing of the drawn header's inset arithmetic is left.
  const floating = messenger("src/features/conversation/floating.ts");
  expect(floating).not.toContain("useHeaderInset");
  expect(floating).not.toContain("TITLE_EXTRA");
});

/** The floating layout's numbers, read by a probe that mounts the hook. */
function floating(draft = "") {
  const seen: { current: Record<string, unknown> } = { current: {} };
  const probe = () => {
    seen.current = useFloatingLayout(draft) as unknown as Record<
      string,
      unknown
    >;
    return null;
  };
  const shown = mount(probe as never, {});
  shown.flush();
  return { seen, shown };
}

test("the timeline starts a little below the native bar and pads its bottom by the composer, less the home indicator iOS adds itself", () => {
  useThemeKind("ios-glass");
  env.insets.bottom = 34;
  const { seen, shown } = floating();
  // No header inset: the list's automatic content inset starts it below the bar.
  expect(seen.current.top).toBe(8);
  // The composer sits above the home indicator; the list adds that height itself.
  expect(seen.current.dock).toBe(34);
  // The composer's height at one line is its own from the first frame (the measure then equals it), so nothing moves when it is first measured (OWN-6).
  const oneLine = env.theme.size.hit;
  expect(seen.current.bottom).toBe(oneLine + 34 + 8);
  // A snackbar rests 16 above the composer, the room of its own side margins (AD5-5).
  expect(seen.current.notice).toBe(oneLine + 34 + 16);
  // The system's soft scroll edge reaches above the glass, and the newest message rests above the edge, not inside it (T10): the list's room includes the edge's whole reach, and the sheet's and the notice's measures do not.
  const softAbove = COMPOSER.ios.softAbove;
  expect(seen.current.rest).toBe(oneLine + 34 + 8 + softAbove);
  expect(seen.current.timelineBottom).toBe(oneLine + 8 + softAbove);
  // The reply's strip takes room besides, which the list makes on its own spring, so it is no part of the list's padding.
  expect(seen.current.rise).toBe(0);
  // The keyboard moves the composer and the list by its own height less this: the room the composer already stands off the bottom, less its gap above the keyboard.
  expect(seen.current.keyboardOffset).toBe(34 - 8);
  shown.unmount();
  // A build without the scroll-edge module draws no soft edge, so the list keeps no room for one.
  scrollEdge.available = false;
  const plain = floating();
  expect(plain.seen.current.timelineBottom).toBe(oneLine + 8);
  expect(plain.seen.current.rest).toBe(oneLine + 34 + 8);
  plain.shown.unmount();
  scrollEdge.available = true;
  // Android has no automatic inset: the list's padding is the whole of it.
  useThemeKind("android");
  env.insets.bottom = 24;
  const android = floating();
  expect(android.seen.current.timelineBottom).toBe(
    android.seen.current.bottom as number,
  );
  expect(android.seen.current.keyboardOffset).toBe(24 - 8);
  android.shown.unmount();
});

test("a chat opened with a draft has the composer at the draft's height from its first frame, and the history's room above it with it, so nothing moves when the field is measured (OWN-2, T13)", () => {
  const draft =
    "Okay, I will bring the lychee deck to the client meeting and we can go through the numbers together before the call at three";
  for (const kind of ["ios-glass", "android"] as const) {
    useThemeKind(kind);
    env.insets.bottom = 34;
    const empty = floating();
    const drafted = floating(draft);
    const line = env.theme.textStyle.body.rn.lineHeight;
    // The field is several lines tall at the first frame, and the list's room follows it in the same render.
    expect(drafted.seen.current.bottom as number).toBeGreaterThan(
      (empty.seen.current.bottom as number) + 2 * line - 1,
    );
    expect(drafted.seen.current.timelineBottom as number).toBeGreaterThan(
      (empty.seen.current.timelineBottom as number) + 2 * line - 1,
    );
    empty.shown.unmount();
    drafted.shown.unmount();
  }
});

test("the composer and the list follow the keyboard frame by frame and settle a fixed gap above it, with or without a home indicator", () => {
  // The composer's layer is translated by -height + the opened offset (keyboard-controller's sticky view); the list's padding is the keyboard's height less the same offset, over what it has with the keyboard down.
  const composer = 52;
  for (const [kind, os, bottomInset] of [
    ["ios-glass", "ios", 34],
    ["ios-glass", "ios", 0],
    ["android", "android", 48],
    ["android", "android", 0],
  ] as const) {
    useThemeKind(kind);
    env.system.os = os;
    env.insets.bottom = bottomInset;
    const { seen, shown } = floating();
    const layout = seen.current as unknown as {
      dock: number;
      bottom: number;
      timelineBottom: number;
      keyboardOffset: number;
      setComposerHeight: (height: number) => void;
    };
    layout.setComposerHeight(composer);
    shown.update({});
    shown.flush();
    const grown = seen.current as unknown as typeof layout;
    const layer = draw(FloatingLayer, {
      keyboardOffset: grown.keyboardOffset,
      children: createElement("View", {}),
    }) as Node;
    const opened = (layer.props.offset as { closed: number; opened: number })
      .opened;
    // The list's padding below its content with the keyboard down, as the screen counts it.
    const resting = (os === "ios" ? bottomInset : 0) + grown.timelineBottom;
    for (const height of [291, 336]) {
      let lastComposer = grown.dock;
      for (const progress of [0, 0.25, 0.5, 0.75, 1]) {
        const frame = height * progress;
        // Where the composer's bottom edge is, from the screen's bottom.
        const composerBottom = grown.dock + frame - opened * progress;
        // Where the content ends, from the screen's bottom.
        const contentBottom =
          resting + Math.max(0, frame - grown.keyboardOffset);
        // It rises with the keyboard, never back.
        expect(composerBottom).toBeGreaterThanOrEqual(lastComposer);
        lastComposer = composerBottom;
        if (progress === 0) expect(composerBottom).toBe(grown.dock);
        if (progress === 1) expect(composerBottom).toBeCloseTo(height + 8);
        // At rest, up or down, the newest message ends 8 above the composer, and above the soft edge that reaches over it on iOS.
        if (progress === 0 || progress === 1)
          expect(contentBottom - composerBottom - composer).toBeCloseTo(
            8 + (os === "ios" ? COMPOSER.ios.softAbove : 0),
          );
      }
    }
    shown.unmount();
  }
  env.system.os = "ios";
});

test("the floating layer is the screen's size and moves with the keyboard without taking touches of its own", () => {
  useThemeKind("ios-glass");
  const child = createElement("View", { testID: "composer" });
  const layer = draw(FloatingLayer, { keyboardOffset: 26, children: child });
  expect(String((layer as Node).type)).toBe("KeyboardStickyView");
  expect((layer as Node).props).toMatchObject({
    pointerEvents: "box-none",
    offset: { closed: 0, opened: 26 },
    style: {
      position: "absolute",
      top: 0,
      right: 0,
      bottom: 0,
      left: 0,
    },
  });
});

test("the timeline lays out under the bar by the list's own content inset", () => {
  useThemeKind("ios-glass");
  const { element } = timeline([message(1)]);
  expect(list(element).props.contentInsetAdjustmentBehavior).toBe("automatic");
});

test("on Android a group's avatar in the bar's title is M3 Expressive's 4-sided cookie, and a person's or an unknown chat's a circle; iOS keeps circles", () => {
  const { SHAPE_PATHS } = shapeArt;
  const cookie = (tree: unknown) =>
    nodes(tree, "Path").some(
      (node) => node.props.d === SHAPE_PATHS.cookie4Sided,
    );
  useThemeKind("android");
  expect(
    cookie(titleView(header({ chat: { ...chat, group: true } }).tree)),
  ).toBe(true);
  expect(
    cookie(titleView(header({ chat: { ...chat, group: false } }).tree)),
  ).toBe(false);
  expect(cookie(titleView(header().tree))).toBe(false);
  useThemeKind("ios-glass");
  expect(
    cookie(titleView(header({ chat: { ...chat, group: true } }).tree)),
  ).toBe(false);
});

test("a chat opens on the conversation's own frame, the chat's header and the composer in their final state, and never a line of words about loading (OWN-6)", () => {
  const screen = messenger(
    "src/features/conversation/screens/ConversationScreen.tsx",
  );
  expect(screen).not.toContain("Opening chat");
  expect(screen).not.toContain('state="loading"');
  // The push's first frame is this same screen, one tree: the header and the composer are not mounted twice.
  expect(messenger("app/chats/[chatKey].tsx")).toContain(
    "skeleton={<ConversationScreen opening />}",
  );
  // A chat this phone does not hold is the kit's empty state with its icon, not a bare sentence under a generic title.
  expect(screen).toContain('<EmptyState icon="chats"');
});

test("the reply's strip is held while it goes back into the field: from the render in which it stops until the effects spring has settled; the reply sheet, which has its own way out, is not held", () => {
  const timers = fakeTimers();
  const seen: boolean[] = [];
  let present = true;
  let holdable = true;
  const probe = () => {
    seen.push(useLeaving(present, holdable, timers));
    return null;
  };
  const shown = mount(probe as never, {});
  shown.flush();
  expect(seen.at(-1)).toBe(false);
  present = false;
  shown.update({});
  shown.flush();
  // Leaving at once, in the render the strip stopped in.
  expect(seen.at(-1)).toBe(true);
  timers.advance(100);
  expect(timers.pending()).toBe(1);
  timers.advance(200);
  shown.update({});
  shown.flush();
  expect(seen.at(-1)).toBe(false);
  // The sheet going is not held.
  present = true;
  holdable = false;
  shown.update({});
  shown.flush();
  present = false;
  shown.update({});
  shown.flush();
  expect(seen.at(-1)).toBe(false);
  shown.unmount();
});
