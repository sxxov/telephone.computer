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

/** Renders the Chats frame with a marker for the list, and the header it was given. */
function frame(overrides: r<Record<string, unknown>> = {}) {
  const pressed: Pressed = [];
  let header: unknown;
  const tree = draw(ChatsLayout, {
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
      header = given;
      return createElement("View", { testID: "list" });
    },
    ...overrides,
  });
  return { tree, pressed, header: render(header) };
}

/** Where a marker or labelled control comes in the drawn tree, in document order. */
function position(tree: unknown, id: string): number {
  return everyNode(tree).findIndex(
    (node: r<Node>) =>
      node.props.testID === id || accessibilityLabelOf(node) === id,
  );
}

test("on iOS the avatar and Compose float over the list, which carries the carousel and search with its rows", () => {
  useThemeKind("ios-glass");
  env.insets.top = 54;
  const { tree, header, pressed } = frame();
  // The header is drawn after the list, so it sits over the rows.
  const list = position(tree, "list");
  expect(list).toBeGreaterThanOrEqual(0);
  expect(position(tree, "Settings")).toBeGreaterThan(list);
  expect(position(tree, "Compose")).toBeGreaterThan(list);
  // The rows start under the floating controls: 54 + 56.
  const spacer = nodes(header, "View").find(
    (node) => styleOf(node).height === 110,
  );
  expect(spacer).toBeDefined();
  // The tabs and the search capsule are in what the list shows above its rows.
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
  // The avatar holds a view, so it is drawn here as a 44 pt button; Compose is the system glass circle.
  expect(styleOf(pressable(tree, "Settings"))).toMatchObject({
    width: 44,
    height: 44,
  });
  const compose = pressable(tree, "Compose").props.native as Node;
  expect(modifierOf(compose, "buttonStyle").style).toBe("glass");
  expect(modifierOf(compose, "buttonBorderShape").shape).toBe("circle");
  (pressable(tree, "Settings").props.onPress as () => void)();
  (pressable(tree, "Compose").props.onPress as () => void)();
  expect(pressed).toEqual(["settings", "compose"]);
  expect(decorations(tree)).toEqual([]);
});

test("on Android the app bar, tab row and search bar stay above a list that scrolls beneath them", () => {
  useThemeKind("android");
  const { tree, header } = frame();
  const bar = position(tree, "Settings");
  const tabs = position(tree, "Family, 7 unread");
  const search = position(tree, "Search messages and memories");
  const list = position(tree, "list");
  expect(bar).toBeGreaterThanOrEqual(0);
  expect(bar).toBeLessThan(tabs);
  expect(tabs).toBeLessThan(search);
  expect(search).toBeLessThan(list);
  // What scrolls with the rows is only the notices.
  expect(nodes(header, "Pressable")).toHaveLength(0);
  expect(
    nodes(header, "View").some((node) => node.props.testID === "notices"),
  ).toBe(true);
  expect(touchHeight(pressable(tree, "Search messages and memories"))).toBe(56);
  expect(nodes(tree, "GlassView")).toHaveLength(0);
  expect(decorations(tree)).toEqual([]);
});

test("the avatar is the signed-in person's initials, or a person icon while signed out", () => {
  useThemeKind("ios-glass");
  const signedIn = frame().tree;
  const initials = nodes(pressable(signedIn, "Settings"), "Text");
  expect(initials.map(text)).toEqual(["AR"]);
  const signedOut = frame({ account: null }).tree;
  expect(nodes(pressable(signedOut, "Settings"), "Text")).toHaveLength(0);
  // Signed out the button is the system glass circle with the person glyph.
  expect(
    nodes(pressable(signedOut, "Settings").props.native, "SwiftImage")[0]?.props
      .systemName,
  ).toBe(ICONS.person.ios);
  expect(nameOfEmail("aisha.rahman@example.com")).toBe("aisha rahman");
  expect(nameOfEmail("sam_lee+work@example.com")).toBe("sam lee work");
  expect(nameOfEmail("@example.com")).toBe("@example.com");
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
    (node) => styleOf(node).borderRadius === 22,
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
