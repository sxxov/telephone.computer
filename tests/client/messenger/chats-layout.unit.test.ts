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
    onSearch: () => pressed.push("search"),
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

test("on iOS the bar is the system's: the avatar leads, Compose trails, and the page draws no header of its own", () => {
  useThemeKind("ios-glass");
  env.insets.top = 54;
  const { tree, pressed } = frame();
  // The avatar is a custom bar item: a 44 pt button, labelled, holding the 34 pt avatar.
  const [view] = nodes(toolbar(tree, "left"), "Stack.Toolbar.View");
  const settings = pressable(view, "Settings");
  expect(styleOf(settings)).toMatchObject({ width: 44, height: 44 });
  expect(nodes(settings, "Text").map(text)).toEqual(["AR"]);
  expect(
    nodes(settings, "View").some(
      (node) => styleOf(node).width === 34 && styleOf(node).height === 34,
    ),
  ).toBe(true);
  // Compose is a bar button with its SF Symbol and its label.
  const [compose] = nodes(toolbar(tree, "right"), "Stack.Toolbar.Button");
  expect(compose?.props).toMatchObject({
    icon: ICONS.compose.ios,
    accessibilityLabel: "Compose",
  });
  (settings.props.onPress as () => void)();
  (compose?.props.onPress as () => void)();
  expect(pressed).toEqual(["settings", "compose"]);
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

test("on iOS the list carries the Space tabs, the search capsule and the notices as its header, under the large title", () => {
  useThemeKind("ios-glass");
  const { header, tree } = frame();
  expect(
    nodes(header, "Pressable").map((node) => node.props.accessibilityLabel),
  ).toEqual([
    "All, 9 unread",
    "Family, 7 unread",
    "Work, 1 unread",
    "New Space",
    "Search messages and memories",
  ]);
  expect(
    nodes(header, "View").some((node) => node.props.testID === "notices"),
  ).toBe(true);
  // No spacer for the bar: the list starts below it by its own content inset.
  expect(
    nodes(header, "View").filter((node) => styleOf(node).height === 110),
  ).toHaveLength(0);
  // Nothing of it is drawn beside the list, and the bar's items come before the list, so the list is the first scroll view.
  expect(position(tree, "All, 9 unread")).toBe(-1);
  expect(position(tree, "Search messages and memories")).toBe(-1);
  const bar = everyNode(tree).findIndex(
    (node) => node.type === "Stack.Toolbar",
  );
  expect(bar).toBeGreaterThanOrEqual(0);
  expect(bar).toBeLessThan(position(tree, "list"));
});

test("on Android the tab row and search bar stay above a list that scrolls beneath the top app bar", () => {
  useThemeKind("android");
  const { tree, header } = frame();
  const tabs = position(tree, "Family, 7 unread");
  const search = position(tree, "Search messages and memories");
  const list = position(tree, "list");
  expect(tabs).toBeGreaterThanOrEqual(0);
  expect(tabs).toBeLessThan(search);
  expect(search).toBeLessThan(list);
  // What scrolls with the rows is only the notices.
  expect(nodes(header, "Pressable")).toHaveLength(0);
  expect(
    nodes(header, "View").some((node) => node.props.testID === "notices"),
  ).toBe(true);
  expect(touchHeight(pressable(tree, "Search messages and memories"))).toBe(56);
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

/** What swiping the page does: the handlers the page's root view was given, as a drag ends. */
function swipe(
  selected: string,
  drag: r<{ dx: number; dy: number; vx: number }>,
) {
  const { tree, pressed } = frame({ selected });
  const handlers = (tree as Node).props as Record<string, unknown>;
  const release = handlers.onPanResponderRelease as (
    event: unknown,
    drag: unknown,
  ) => void;
  release({}, drag);
  return pressed;
}

test("swiping the page sideways switches to the next Space on a swipe left and the previous one on a swipe right", () => {
  useThemeKind("ios-glass");
  expect(swipe("all", { dx: -90, dy: 8, vx: -0.2 })).toEqual([
    "select group:g-family",
  ]);
  expect(swipe("group:g-family", { dx: -90, dy: 8, vx: -0.2 })).toEqual([
    "select group:g-work",
  ]);
  expect(swipe("group:g-work", { dx: 90, dy: -8, vx: 0.2 })).toEqual([
    "select group:g-family",
  ]);
  // A short flick that is fast enough counts too.
  expect(swipe("all", { dx: -30, dy: 2, vx: -0.9 })).toEqual([
    "select group:g-family",
  ]);
});

test("a drag that is short and slow, mostly downward, or past the first or last Space does not switch", () => {
  useThemeKind("ios-glass");
  expect(swipe("all", { dx: -30, dy: 2, vx: -0.1 })).toEqual([]);
  expect(swipe("all", { dx: -90, dy: 80, vx: -0.5 })).toEqual([]);
  expect(swipe("all", { dx: 120, dy: 0, vx: 0.6 })).toEqual([]);
  expect(swipe("group:g-work", { dx: -120, dy: 0, vx: -0.6 })).toEqual([]);
  // A selected tab the carousel does not hold changes nothing.
  expect(swipe("group:gone", { dx: -120, dy: 0, vx: -0.6 })).toEqual([]);
});

test("the page takes a sideways drag and leaves a scroll to the list", () => {
  useThemeKind("ios-glass");
  const handlers = (frame().tree as Node).props as Record<string, unknown>;
  const takes = handlers.onMoveShouldSetPanResponder as (
    event: unknown,
    drag: unknown,
  ) => boolean;
  expect(takes({}, { dx: 40, dy: 5, vx: 0.3 })).toBe(true);
  expect(takes({}, { dx: -40, dy: 5, vx: -0.3 })).toBe(true);
  expect(takes({}, { dx: 10, dy: 0, vx: 0.1 })).toBe(false);
  expect(takes({}, { dx: 40, dy: 40, vx: 0.1 })).toBe(false);
  expect(takes({}, { dx: 3, dy: 90, vx: 0 })).toBe(false);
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

test("exactly the chosen tab is selected", () => {
  useThemeKind("ios-glass");
  for (const [selected, label] of [
    ["all", "All, 9 unread"],
    ["group:g-family", "Family, 7 unread"],
    ["group:g-work", "Work, 1 unread"],
  ] as const) {
    const { header } = frame({ selected });
    const chosen = nodes(header, "Pressable")
      .filter((node) => node.props.accessibilityRole === "tab")
      .filter(
        (node) =>
          (node.props.accessibilityState as { selected: boolean }).selected,
      );
    expect(chosen.map((node) => node.props.accessibilityLabel)).toEqual([
      label,
    ]);
  }
});

test("each tab's badge is its unread count; a group still being read has none, and the count caps at 99+", () => {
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
  const labels = nodes(header, "Pressable")
    .filter((node) => node.props.accessibilityRole === "tab")
    .map((node) => node.props.accessibilityLabel);
  expect(labels).toEqual([
    "All, 99+ unread",
    "Family, 7 unread",
    "Work",
    "Friends",
  ]);
  // The badges drawn are the counts, in the tint pill.
  const counts = nodes(header, "Text")
    .map(text)
    .filter((value) => /^(\d+|99\+)$/u.test(value));
  expect(counts).toEqual(["99+", "7"]);
});

test("the carousel ends with the New Space button, and the capsule opens search", () => {
  useThemeKind("ios-glass");
  const { header, pressed } = frame();
  const add = nodes(header, "Pressable").find(
    (node) => node.props.accessibilityLabel === "New Space",
  )!;
  // The small circle sits in a 44 pt frame that takes the tap.
  expect(modifierOf(add.props.native as Node, "frame")).toMatchObject({
    minWidth: 44,
    minHeight: 44,
  });
  (add.props.onPress as () => void)();
  const capsule = nodes(header, "Pressable").find(
    (node) => node.props.accessibilityLabel === "Search messages and memories",
  )!;
  (capsule.props.onPress as () => void)();
  expect(pressed).toEqual(["new group", "search"]);
  // The capsule has the design's 16 pt margins.
  const frameOf = nodes(header, "View").find(
    (node) =>
      styleOf(node).borderRadius === 22 &&
      styleOf(node).marginHorizontal !== undefined,
  );
  expect(styleOf(frameOf!)).toMatchObject({
    marginHorizontal: 16,
    marginTop: 12,
    marginBottom: 16,
  });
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
