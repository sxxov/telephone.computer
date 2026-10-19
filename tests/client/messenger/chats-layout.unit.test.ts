import { expect, test } from "bun:test";
import { ICONS } from "../../../packages/client/messenger/src/ui/icons";
import { nameOfEmail } from "../../../packages/client/messenger/src/features/chats/identity";
import {
  chatTabs,
  tabKey,
  viewOfTab,
} from "../../../packages/client/messenger/src/features/chats/tabs";
import { feature } from "./chats.support";
import {
  accessibilityLabelOf,
  createElement,
  decorations,
  draw,
  env,
  everyNode,
  modifierOf,
  mount,
  nodes,
  symbols,
  pressable,
  render,
  styleOf,
  text,
  touchHeight,
  useThemeKind,
  type Node,
} from "./ui.support";

const ChatsLayout = await feature(
  "chats/components/ChatsLayout.tsx",
  "ChatsLayout",
);
const ChatsNotices = await feature(
  "chats/components/ChatsNotices.tsx",
  "ChatsNotices",
);

const noop = () => undefined;
const group = (groupId: string, name: string) => ({
  groupId,
  name,
  status: "active" as const,
  role: "owner" as const,
  accessEpoch: 1,
});
const FAMILY = group("g-family", "Family");
const WORK = group("g-work", "Work");

type Pressed = string[];

/** The props of the Chats frame, with a marker for the list and the header the list was given. */
function frameProps(
  pressed: wr<Pressed>,
  overrides: r<Record<string, unknown>> = {},
  seen: wr<{ header?: unknown }> = {},
): Record<string, unknown> {
  return {
    account: { name: nameOfEmail("aisha.rahman@example.com"), seed: "user-1" },
    tabs: chatTabs(9, [FAMILY, WORK], { "g-family": 7, "g-work": 1 }),
    selected: "all",
    onSelect: (key: string) => pressed.push(`select ${key}`),
    onNewGroup: () => pressed.push("new group"),
    onSettings: () => pressed.push("settings"),
    onCompose: () => pressed.push("compose"),
    searchBar: createElement("View", { testID: "search-bar" }),
    searching: false,
    results: createElement("View", { testID: "results" }),
    notices: createElement("View", { testID: "notices" }),
    list: (given: unknown) => {
      seen.header = given;
      return createElement("View", { testID: "list" });
    },
    ...overrides,
  };
}

/** Renders the Chats frame, and the header it handed the list. */
function frame(overrides: r<Record<string, unknown>> = {}) {
  const pressed: Pressed = [];
  const seen: { header?: unknown } = {};
  const tree = draw(ChatsLayout, frameProps(pressed, overrides, seen));
  return { tree, pressed, header: render(seen.header) };
}

/** Where a marker or labelled control comes in the drawn tree, in document order. */
function position(tree: unknown, id: string): number {
  return everyNode(tree).findIndex(
    (node: r<Node>) =>
      node.props.testID === id || accessibilityLabelOf(node) === id,
  );
}

/** The bar items declared on one side of the native bar. */
function toolbar(tree: unknown, placement: "left" | "right"): Node {
  const found = nodes(tree, "Stack.Toolbar").find(
    (node) => node.props.placement === placement,
  );
  if (found === undefined) throw new Error(`No ${placement} toolbar`);
  return found;
}

test("on iOS the bar is the system's: the avatar leads as a circle, New Space and Compose trail apart, and the page draws no header of its own", () => {
  useThemeKind("ios-glass");
  env.insets.top = 54;
  const { tree, pressed } = frame();
  // The avatar is a custom bar item with no glass capsule around it: a 44 pt button, labelled, that the 44 pt avatar fills.
  const [view] = nodes(toolbar(tree, "left"), "Stack.Toolbar.View");
  expect(view?.props.hidesSharedBackground).toBe(true);
  const settings = pressable(view, "Settings");
  expect(styleOf(settings)).toMatchObject({ width: 44, height: 44 });
  expect(nodes(settings, "Text").map(text)).toEqual(["AR"]);
  expect(
    nodes(settings, "View").some(
      (node) => styleOf(node).width === 44 && styleOf(node).height === 44,
    ),
  ).toBe(true);
  // New Space and Compose are bar buttons with their SF Symbols and labels, each on a glass circle of its own.
  const right = toolbar(tree, "right");
  const [newSpace, compose] = nodes(right, "Stack.Toolbar.Button");
  expect(newSpace?.props).toMatchObject({
    icon: ICONS.add.ios,
    accessibilityLabel: "New Space",
  });
  expect(compose?.props).toMatchObject({
    icon: ICONS.compose.ios,
    accessibilityLabel: "Compose",
  });
  expect(newSpace?.props.separateBackground).toBe(true);
  expect(compose?.props.separateBackground).toBe(true);
  (settings.props.onPress as () => void)();
  (newSpace?.props.onPress as () => void)();
  (compose?.props.onPress as () => void)();
  expect(pressed).toEqual(["settings", "new group", "compose"]);
  // Nothing of the old drawn header is left: no glass controls, no fade, no spacer.
  expect(nodes(tree, "GlassView")).toHaveLength(0);
  expect(nodes(tree, "SwiftButton")).toHaveLength(0);
  expect(
    everyNode(tree).filter((node) =>
      String(styleOf(node).experimental_backgroundImage).startsWith(
        "linear-gradient",
      ),
    ),
  ).toHaveLength(0);
  expect(decorations(tree)).toEqual([]);
});

test("on iOS the list carries the Space switcher and the notices as its header, under the large title, and the search bar is the system's", () => {
  useThemeKind("ios-glass");
  const { header, tree, pressed } = frame();
  // The views are the system's segmented picker, each with its unread count; New Space is in the bar, not here.
  const [picker] = nodes(header, "Picker");
  expect(picker?.props).toMatchObject({
    label: "Chat views",
    selection: "all",
  });
  expect(modifierOf(picker!, "pickerStyle").style).toBe("segmented");
  expect(nodes(picker?.props.children, "SwiftText").map(text)).toEqual([
    "All · 9",
    "Family · 7",
    "Work · 1",
  ]);
  (picker?.props.onSelectionChange as (key: string) => void)(
    tabKey({ kind: "paid", groupId: "g-work" }),
  );
  expect(pressed).toEqual([
    `select ${tabKey({ kind: "paid", groupId: "g-work" })}`,
  ]);
  expect(
    nodes(header, "View").some((node) => node.props.testID === "notices"),
  ).toBe(true);
  // No spacer for the bar: the list starts below it by its own content inset.
  expect(
    nodes(header, "View").filter((node) => styleOf(node).height === 110),
  ).toHaveLength(0);
  // The bar's items come before the list, so the list is the first scroll view.
  // The search bar is declared in the navigation bar, and the page draws no capsule of its own.
  expect(position(tree, "search-bar")).toBeGreaterThanOrEqual(0);
  expect(position(tree, "Search messages and memories")).toBe(-1);
  const bar = everyNode(tree).findIndex(
    (node) => node.type === "Stack.Toolbar",
  );
  expect(bar).toBeGreaterThanOrEqual(0);
  expect(bar).toBeLessThan(position(tree, "list"));
});

test("on iOS more Spaces than the segments can hold switch through the system's menu picker, and with no Space there is nothing to switch", () => {
  useThemeKind("ios-glass");
  const spaces = ["a", "b", "c", "d"].map((id) => group(`g-${id}`, id));
  const many = frame({ tabs: chatTabs(0, spaces, {}) });
  const [picker] = nodes(many.header, "Picker");
  expect(modifierOf(picker!, "pickerStyle").style).toBe("menu");
  expect(nodes(picker?.props.children, "SwiftText").map(text)).toEqual([
    "All",
    "a",
    "b",
    "c",
    "d",
  ]);
  const none = frame({ tabs: chatTabs(3, [], {}) });
  expect(nodes(none.header, "Picker")).toHaveLength(0);
});

test("on Android the tab row stays over the top of a list that scrolls beneath the top app bar, and the search bar is the app bar's", () => {
  useThemeKind("android");
  const { tree, header } = frame();
  // The tabs are pinned under the large title, over the top of the list (DR-13), so they come after it.
  const [pinned] = nodes(tree, "Animated.View").filter(
    (node) => styleOf(node).position === "absolute",
  );
  expect(position(pinned, "Family, 7 unread")).toBeGreaterThanOrEqual(0);
  expect(position(pinned, "list")).toBe(-1);
  expect(position(tree, "list")).toBeLessThan(
    position(tree, "Family, 7 unread"),
  );
  expect(position(tree, "search-bar")).toBeGreaterThanOrEqual(0);
  expect(position(tree, "Search messages and memories")).toBe(-1);
  // The tab row sits 4 dp under the large title, so a raised count clears it (b30f60e5).
  const row = nodes(tree, "View").find(
    (node) =>
      styleOf(node).paddingTop === 4 &&
      nodes(node, "ScrollView").some(
        (scroll) => scroll.props.accessibilityRole === "tablist",
      ),
  );
  expect(row).toBeDefined();
  // What scrolls with the rows is only the notices.
  expect(
    nodes(header, "View").some((node) => node.props.testID === "notices"),
  ).toBe(true);
  // The avatar is 48 dp, in the app bar's leading slot.
  const [view] = nodes(toolbar(tree, "left"), "Stack.Toolbar.View");
  expect(touchHeight(pressable(view, "Settings"))).toBe(48);
  expect(nodes(tree, "GlassView")).toHaveLength(0);
  expect(decorations(tree)).toEqual([]);
});

test("on Android Compose is an app bar action drawn from its Material Symbol, once the symbol is drawn", async () => {
  useThemeKind("android");
  env.system.os = "android";
  env.native.drawn.length = 0;
  try {
    const shown = mount(ChatsLayout, frameProps([]));
    shown.flush();
    await new Promise<void>((done) => setTimeout(done, 0));
    shown.flush();
    const [compose] = nodes(
      toolbar(shown.tree, "right"),
      "Stack.Toolbar.Button",
    );
    expect(compose?.props).toMatchObject({
      accessibilityLabel: "Compose",
      icon: { uri: expect.stringContaining(ICONS.compose.android) },
    });
    shown.unmount();
  } finally {
    env.system.os = "ios";
  }
});

test("the avatar is the signed-in person's initials, or a person button while signed out", () => {
  useThemeKind("ios-glass");
  const signedIn = frame().tree;
  expect(nodes(pressable(signedIn, "Settings"), "Text").map(text)).toEqual([
    "AR",
  ]);
  const signedOut = frame({ account: null }).tree;
  expect(nodes(toolbar(signedOut, "left"), "Stack.Toolbar.View")).toHaveLength(
    0,
  );
  const [person] = nodes(toolbar(signedOut, "left"), "Stack.Toolbar.Button");
  expect(person?.props).toMatchObject({
    icon: ICONS.person.ios,
    accessibilityLabel: "Settings",
  });
  expect(nameOfEmail("aisha.rahman@example.com")).toBe("aisha rahman");
  expect(nameOfEmail("sam_lee+work@example.com")).toBe("sam lee work");
  expect(nameOfEmail("@example.com")).toBe("@example.com");
});

type Handlers = Record<string, (...args: readonly unknown[]) => unknown>;
const at = (x: number, y: number) => ({ nativeEvent: { pageX: x, pageY: y } });

/**
 * Drags the page the way the responder system does: the finger comes down at
 * `from`, moves to `to` (the page takes the drag or not), and lifts at speed
 * `vx`. What the page did is the log: the motion it made and the Spaces it chose.
 */
function dragged(
  page: unknown,
  gesture: r<{ from: [number, number]; to: [number, number]; vx?: number }>,
) {
  const handlers = (page as Node).props as Handlers;
  const [fromX, fromY] = gesture.from;
  const [toX, toY] = gesture.to;
  const vx = gesture.vx ?? 0;
  handlers.onTouchStart?.(at(fromX, fromY));
  const taken =
    handlers.onMoveShouldSetPanResponder?.(at(toX, toY), { vx }) === true;
  if (taken) {
    handlers.onPanResponderMove?.(at(toX, toY), { vx });
    handlers.onPanResponderRelease?.(at(toX, toY), { vx });
  }
  return { taken, log: [...env.native.motion] };
}

/** The page on a screen `selected` on a Space, its motion and choices logged together in the order they happen. */
function swipePage(selected: string) {
  env.native.motion.length = 0;
  env.native.finishes = true;
  return draw(ChatsLayout, frameProps(env.native.motion, { selected }));
}

const WIDTH = 390;

test("a swipe left follows the finger, slides the list off, and brings the next Space in from the other side", () => {
  useThemeKind("ios-glass");
  const result = dragged(swipePage("all"), {
    from: [300, 400],
    to: [180, 410],
    vx: -0.2,
  });
  expect(result.taken).toBe(true);
  // It follows the finger, slides off to the left on the native driver, and the Space changes while the list is off screen.
  expect(result.log).toEqual([
    "set -120",
    `timing -${WIDTH} native`,
    `set ${WIDTH}`,
    "select group:g-family",
    "timing 0 native",
  ]);
});

test("a swipe right goes back a Space, and a quick flick is enough", () => {
  useThemeKind("ios-glass");
  expect(
    dragged(swipePage("group:g-work"), { from: [100, 400], to: [220, 400] })
      .log,
  ).toEqual([
    "set 120",
    `timing ${WIDTH} native`,
    `set -${WIDTH}`,
    "select group:g-family",
    "timing 0 native",
  ]);
  const flick = dragged(swipePage("all"), {
    from: [300, 400],
    to: [270, 402],
    vx: -0.9,
  });
  expect(flick.log).toContain("select group:g-family");
});

test("a short, slow drag springs back and chooses nothing", () => {
  useThemeKind("ios-glass");
  const result = dragged(swipePage("all"), {
    from: [300, 400],
    to: [270, 400],
    vx: -0.1,
  });
  expect(result.taken).toBe(true);
  expect(result.log).toEqual(["set -30", "spring 0 native"]);
});

test("past the first or last Space the list is held back, and springs back", () => {
  useThemeKind("ios-glass");
  // Nothing before All: the list follows a quarter of the drag.
  expect(
    dragged(swipePage("all"), { from: [100, 400], to: [220, 400], vx: 0.6 })
      .log,
  ).toEqual(["set 30", "spring 0 native"]);
  expect(
    dragged(swipePage("group:g-work"), {
      from: [300, 400],
      to: [180, 400],
      vx: -0.6,
    }).log,
  ).toEqual(["set -30", "spring 0 native"]);
  // A tab the carousel does not hold has no neighbours.
  expect(
    dragged(swipePage("group:gone"), { from: [300, 400], to: [180, 400] }).log,
  ).toEqual(["set -30", "spring 0 native"]);
});

test("a drag that starts within 24 points of either screen edge is left to the system", () => {
  useThemeKind("ios-glass");
  // Android's gesture back, iOS's edge swipe: the page never takes them.
  for (const x of [0, 10, 23.9, WIDTH - 10, WIDTH - 1]) {
    const result = dragged(swipePage("group:g-family"), {
      from: [x, 400],
      to: [x < 100 ? x + 150 : x - 150, 400],
      vx: x < 100 ? 0.8 : -0.8,
    });
    expect(result.taken).toBe(false);
    expect(result.log).toEqual([]);
  }
  // Just inside the zone it is the page's.
  expect(
    dragged(swipePage("group:g-family"), { from: [30, 400], to: [200, 400] })
      .taken,
  ).toBe(true);
});

test("a drag that runs down, or barely moves, is the list's to scroll", () => {
  useThemeKind("ios-glass");
  for (const to of [
    [340, 440],
    [305, 400],
    [303, 500],
  ] as const)
    expect(
      dragged(swipePage("group:g-family"), { from: [300, 400], to: [...to] })
        .taken,
    ).toBe(false);
  expect(env.native.motion).toEqual([]);
});

test("the drag is measured from where the finger came down, so the list does not jump when the page takes it", () => {
  useThemeKind("ios-glass");
  const handlers = (swipePage("all") as Node).props as Handlers;
  handlers.onTouchStart?.(at(300, 400));
  // Just over the 16 point start: taken, and the first move is the whole 20 points, not a restart from zero.
  expect(handlers.onMoveShouldSetPanResponder?.(at(280, 400), { vx: 0 })).toBe(
    true,
  );
  handlers.onPanResponderMove?.(at(280, 400), { vx: 0 });
  expect(env.native.motion).toEqual(["set -20"]);
});

test("a gesture the system takes away springs back and chooses nothing", () => {
  useThemeKind("ios-glass");
  const page = swipePage("all");
  const handlers = (page as Node).props as Handlers;
  handlers.onTouchStart?.(at(300, 400));
  handlers.onMoveShouldSetPanResponder?.(at(200, 400), { vx: -0.3 });
  handlers.onPanResponderMove?.(at(200, 400), { vx: -0.3 });
  handlers.onPanResponderTerminate?.();
  expect(env.native.motion).toEqual(["set -100", "spring 0 native"]);
});

test("a slide that a new touch cut short does not change the Space", () => {
  useThemeKind("ios-glass");
  env.native.motion.length = 0;
  const page = swipePage("all");
  env.native.finishes = false;
  try {
    expect(
      dragged(page, { from: [300, 400], to: [180, 400], vx: -0.3 }).log,
    ).toEqual(["set -120", `timing -${WIDTH} native`]);
  } finally {
    env.native.finishes = true;
  }
});

test("with Reduce Motion on, a swipe changes the Space at once and nothing moves", async () => {
  useThemeKind("ios-glass");
  env.native.reduceMotion = true;
  env.native.motion.length = 0;
  try {
    const shown = mount(ChatsLayout, frameProps(env.native.motion));
    shown.flush();
    await new Promise<void>((done) => setTimeout(done, 0));
    // The setting is read at start.
    expect(
      dragged(shown.tree, { from: [300, 400], to: [180, 400], vx: -0.2 }).log,
    ).toEqual(["select group:g-family"]);
    // A short drag does nothing at all, and neither does a system takeover.
    env.native.motion.length = 0;
    expect(
      dragged(shown.tree, { from: [300, 400], to: [270, 400], vx: -0.1 }).log,
    ).toEqual([]);
    ((shown.tree as Node).props as Handlers).onPanResponderTerminate?.();
    expect(env.native.motion).toEqual([]);
    // Turning it off again brings the motion back, without restarting the screen.
    env.native.accessibility.get("reduceMotionChanged")?.(false);
    env.native.motion.length = 0;
    expect(
      dragged(shown.tree, { from: [300, 400], to: [270, 400], vx: -0.1 }).log,
    ).toEqual(["set -30", "spring 0 native"]);
    shown.unmount();
    expect(env.native.accessibility.has("reduceMotionChanged")).toBe(false);
  } finally {
    env.native.reduceMotion = false;
  }
});

test("the list moves with the finger: it is the view that slides, and on Android the tab row stays put above it", () => {
  useThemeKind("ios-glass");
  const ios = nodes(frame().tree, "Animated.View")[0]!;
  expect(styleOf(ios).flex).toBe(1);
  expect(JSON.stringify(styleOf(ios).transform)).toContain("translateX");
  expect(nodes(ios, "View").some((node) => node.props.testID === "list")).toBe(
    true,
  );
  useThemeKind("android");
  const { tree } = frame();
  const android = nodes(tree, "Animated.View")[0]!;
  expect(
    nodes(android, "View").some((node) => node.props.testID === "list"),
  ).toBe(true);
  expect(() => pressable(android, "Family, 7 unread")).toThrow();
  expect(pressable(tree, "Family, 7 unread")).toBeDefined();
});

test("tapping a tab switches the list to that paid group's chats; All Chats is the tab with no group", () => {
  useThemeKind("ios-glass");
  const { header, pressed } = frame({ selected: tabKey({ kind: "all" }) });
  const tab = (label: string) =>
    nodes(header, "Pressable").find((node) =>
      String(node.props.accessibilityLabel).startsWith(label),
    )!;
  (tab("Family").props.onPress as () => void)();
  (tab("Work").props.onPress as () => void)();
  (tab("All").props.onPress as () => void)();
  expect(pressed).toEqual([
    "select group:g-family",
    "select group:g-work",
    "select all",
  ]);
  // What a tap chooses is the view the list shows.
  expect(viewOfTab("group:g-family")).toEqual({
    kind: "paid",
    groupId: "g-family",
  });
  expect(viewOfTab("all")).toEqual({ kind: "all" });
  expect(viewOfTab("group:")).toEqual({ kind: "paid", groupId: "" });
  expect(viewOfTab("something else")).toEqual({ kind: "all" });
  for (const view of [
    { kind: "all" as const },
    { kind: "paid" as const, groupId: "g-work" },
  ])
    expect(viewOfTab(tabKey(view))).toEqual(view);
  // A group id can never read as the All tab.
  expect(tabKey({ kind: "paid", groupId: "all" })).not.toBe(
    tabKey({ kind: "all" }),
  );
});

test("exactly the chosen view is selected", () => {
  useThemeKind("ios-glass");
  for (const selected of ["all", "group:g-family", "group:g-work"]) {
    const { header } = frame({ selected });
    const [picker] = nodes(header, "Picker");
    expect(picker?.props.selection).toBe(selected);
  }
});

test("each view's unread count follows its name; a group still being read has none, and the count caps at 99+", () => {
  useThemeKind("ios-glass");
  const tabs = chatTabs(120, [FAMILY, WORK, group("g-new", "Friends")], {
    "g-family": 7,
    "g-work": 0,
    "g-new": null,
  });
  expect(tabs).toEqual([
    { key: "all", label: "All", count: 120 },
    { key: "group:g-family", label: "Family", count: 7 },
    { key: "group:g-work", label: "Work", count: 0 },
    { key: "group:g-new", label: "Friends" },
  ]);
  const { header } = frame({ tabs });
  const [picker] = nodes(header, "Picker");
  expect(nodes(picker?.props.children, "SwiftText").map(text)).toEqual([
    "All · 99+",
    "Family · 7",
    "Work",
    "Friends",
  ]);
  expect(
    nodes(picker?.props.children, "SwiftText").map(
      (node) => modifierOf(node, "tag").tag,
    ),
  ).toEqual(["all", "group:g-family", "group:g-work", "group:g-new"]);
});

test("while the search bar is open its results are the page: no Space tabs, notices or chats, and the bar stays declared", () => {
  for (const kind of ["ios-glass", "android"] as const) {
    useThemeKind(kind);
    const { tree } = frame({ searching: true });
    expect(position(tree, "results")).toBeGreaterThanOrEqual(0);
    expect(position(tree, "search-bar")).toBeGreaterThanOrEqual(0);
    expect(position(tree, "list")).toBe(-1);
    expect(position(tree, "notices")).toBe(-1);
    expect(position(tree, "All, 9 unread")).toBe(-1);
    expect(nodes(tree, "Picker")).toHaveLength(0);
    // Android's New Space is the tab row's button; iOS keeps it in the bar.
    if (kind === "android") expect(position(tree, "New Space")).toBe(-1);
    // The bar's own items stay: Settings leads and Compose trails (Android draws Compose once its symbol is drawn).
    expect(toolbar(tree, "left")).toBeDefined();
    expect(toolbar(tree, "right")).toBeDefined();
    // Swiping sideways does not change the Space under the results.
    const page = tree as unknown as Node;
    expect(page.props.onMoveShouldSetPanResponder).toBeUndefined();
  }
});

test("with the search bar shut the page is the chats, and the results are not drawn", () => {
  useThemeKind("ios-glass");
  const { tree } = frame();
  expect(position(tree, "results")).toBe(-1);
  expect(position(tree, "list")).toBeGreaterThanOrEqual(0);
  expect(
    ((tree as Node).props as Handlers).onMoveShouldSetPanResponder,
  ).toBeDefined();
});

const quietNotices = {
  accountNotices: [],
  draftsFailed: false,
  status: "",
  failed: [],
  onRetry: noop,
  offerLink: false,
  onLink: noop,
};

test("with nothing to say the notices draw nothing", () => {
  useThemeKind("ios-glass");
  expect(draw(ChatsNotices, quietNotices)).toBeNull();
});

test("a source that holds an account back or asks something is said first, a ban as an error and a quiet source as plain text", () => {
  useThemeKind("ios-glass");
  const ban =
    "Instagram suspended this account. Sending and syncing are paused.";
  const quiet =
    "Open WhatsApp on your phone. This account has not heard from WhatsApp for 12 days.";
  const tree = draw(ChatsNotices, {
    ...quietNotices,
    accountNotices: [
      { tone: "blocked", text: ban },
      { tone: "warning", text: quiet },
    ],
  });
  expect(text(tree)).toContain(ban);
  expect(text(tree)).toContain(quiet);
  const [blocked, warning] = nodes(tree, "Text");
  expect(text(blocked)).toBe(ban);
  expect(styleOf(blocked!).color).not.toBe(styleOf(warning!).color);
  expect(
    nodes(tree, "View").filter(
      (node) => node.props.accessibilityRole === "alert",
    ),
  ).toHaveLength(2);
  expect(decorations(tree)).toEqual([]);
});

test("the notices say what failed and offer the way forward, as plain text and text buttons", () => {
  useThemeKind("ios-glass");
  const calls: string[] = [];
  const tree = draw(ChatsNotices, {
    accountNotices: [],
    draftsFailed: true,
    status: "Opening connections",
    failed: ["whatsapp", "instagram"],
    onRetry: () => calls.push("retry"),
    offerLink: true,
    onLink: () => calls.push("link"),
  });
  expect(text(tree)).toContain("Drafts could not be saved on this device.");
  expect(text(tree)).toContain("Opening connections");
  expect(text(tree)).toContain("WhatsApp, Instagram chats could not be read.");
  expect(
    nodes(tree, "View").some(
      (node) => node.props.accessibilityRole === "alert",
    ),
  ).toBe(true);
  (pressable(tree, "Try again").props.onPress as () => void)();
  (pressable(tree, "Link a chat app").props.onPress as () => void)();
  expect(calls).toEqual(["retry", "link"]);
  const retry = pressable(tree, "Try again").props.native as Node;
  expect(
    modifierOf(nodes(retry.props.children, "SwiftText")[0]!, "frame"),
  ).toMatchObject({ minHeight: 44 });
  expect(decorations(tree)).toEqual([]);
});

test("on Android the top app bar takes the grouped page colour while the search results show, so the bar and the results are one surface; iOS sets nothing", () => {
  useThemeKind("android");
  const headerOf = (tree: unknown) =>
    nodes(tree, "Stack.Screen")
      .map(
        (node) =>
          (
            node.props.options as {
              headerStyle?: { backgroundColor?: unknown };
            }
          )?.headerStyle?.backgroundColor,
      )
      .filter((colour) => colour !== undefined);
  expect(headerOf(frame({ searching: true }).tree)).toEqual([
    env.theme.tokens.backgroundGrouped,
  ]);
  expect(headerOf(frame().tree)).toEqual([env.theme.tokens.backgroundList]);
  useThemeKind("ios-glass");
  expect(headerOf(frame({ searching: true }).tree)).toEqual([]);
});
