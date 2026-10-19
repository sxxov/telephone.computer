import { expect, test } from "bun:test";
import { nameOfEmail } from "../../../packages/client/messenger/src/features/chats/identity";
import { chatTabs } from "../../../packages/client/messenger/src/features/chats/tabs";
import { feature } from "./chats.support";
import {
  createElement,
  decorations,
  draw,
  env,
  everyNode,
  mount,
  nodes,
  pressable,
  styleOf,
  text,
  useThemeKind,
  type Node,
} from "./ui.support";

// The Chats screen on Android (DR-16): Google Messages' two tones, Compose's
// own primary scrollable tab row from the app's Material module, and M3's
// search bar on the page.

const { warmNativeSymbols } =
  await import("../../../packages/client/messenger/src/ui/symbols");
const ChatsLayoutAndroid = await feature(
  "chats/components/android/ChatsLayoutAndroid.tsx",
  "ChatsLayoutAndroid",
);
const SpaceTabs = await feature(
  "chats/components/android/SpaceTabs.tsx",
  "SpaceTabs",
);

const group = (groupId: string, name: string) => ({
  groupId,
  name,
  status: "active" as const,
  role: "owner" as const,
  accessEpoch: 1,
});
const TABS = chatTabs(
  9,
  [group("g-family", "Family"), group("g-work", "Work")],
  { "g-family": 7, "g-work": 1 },
);

function frameProps(
  pressed: wr<string[]>,
  overrides: r<Record<string, unknown>> = {},
): Record<string, unknown> {
  return {
    account: { name: nameOfEmail("aisha.rahman@example.com"), seed: "user-1" },
    tabs: TABS,
    selected: "all",
    onSelect: (key: string) => pressed.push(`select ${key}`),
    onNewGroup: () => pressed.push("new group"),
    onSettings: () => pressed.push("settings"),
    onCompose: () => pressed.push("search"),
    searchBar: createElement("View", { testID: "search-bar" }),
    searching: false,
    searchOnOpen: false,
    results: createElement("View", { testID: "results" }),
    notices: createElement("View", { testID: "notices" }),
    // The list puts the header it is given (the notices) above its first row.
    list: (header: unknown) =>
      createElement("View", { testID: "list", children: header }),
    ...overrides,
  };
}

const has = (tree: unknown, id: string) =>
  everyNode(tree).some((node: r<Node>) => node.props.testID === id);

test("on Android Chats is two tones: the bar, title, search bar and tabs on surfaceContainer, the chats in one lighter container with the extra large top corners", () => {
  useThemeKind("android");
  const { tokens } = env.theme;
  const tree = draw(ChatsLayoutAndroid, frameProps([]));
  const [page] = nodes(tree, "View");
  expect(styleOf(page!).backgroundColor).toBe(tokens.backgroundGrouped);
  const [screen] = nodes(tree, "Stack.Screen");
  expect(screen?.props.options).toMatchObject({
    headerTitle: "",
    headerStyle: { backgroundColor: tokens.backgroundGrouped },
  });
  // The large title, then the search bar, the native tab row and the container, in that order.
  const title = nodes(tree, "Text").find((node) => text(node) === "Chats");
  expect(styleOf(title!)).toMatchObject({ fontSize: 28, lineHeight: 36 });
  const search = pressable(tree, "Search messages and memories");
  expect(search.props.accessibilityRole).toBe("search");
  expect(styleOf(search)).toMatchObject({ minHeight: 56 });
  const pill = nodes(tree, "View").find(
    (node) =>
      styleOf(node).borderRadius === 28 &&
      nodes(node, "Pressable").includes(search),
  );
  expect(styleOf(pill!)).toMatchObject({
    overflow: "hidden",
    backgroundColor: tokens.cardGrouped,
  });
  expect(nodes(tree, "TabRowView")).toHaveLength(1);
  const container = nodes(tree, "View").find(
    (node) => styleOf(node).borderTopLeftRadius === 28,
  );
  expect(styleOf(container!)).toMatchObject({
    flex: 1,
    backgroundColor: tokens.cardGrouped,
    borderTopRightRadius: 28,
    overflow: "hidden",
  });
  expect(has(container, "list")).toBe(true);
  expect(has(container, "notices")).toBe(true);
  expect(decorations(tree)).toEqual([]);
});

test("the system search bar is declared only once asked for, so the app bar has no second search button; asking opens it", async () => {
  useThemeKind("android");
  const pressed: string[] = [];
  const shown = mount(ChatsLayoutAndroid, frameProps(pressed));
  expect(has(shown.tree, "search-bar")).toBe(false);
  (
    pressable(shown.tree, "Search messages and memories").props
      .onPress as () => void
  )();
  shown.flush();
  expect(has(shown.tree, "search-bar")).toBe(true);
  // The toolbar builds its search view a moment after the bar is declared; then it opens.
  await new Promise<void>((done) => setTimeout(done, 300));
  expect(pressed).toEqual(["search"]);
  // While it is open the page is its results, with no tabs or chats; a link to search declares it at once.
  shown.update(frameProps(pressed, { searching: true }));
  expect(has(shown.tree, "results")).toBe(true);
  expect(nodes(shown.tree, "TabRowView")).toHaveLength(0);
  expect(has(shown.tree, "list")).toBe(false);
  shown.unmount();
  const linked = draw(
    ChatsLayoutAndroid,
    frameProps([], { searchOnOpen: true }),
  );
  expect(has(linked, "search-bar")).toBe(true);
});

test("the Space switcher is Compose's tab row (55ee26bf): each tab with its count as M3's badge and its spoken name, the selected key, the page's tone", () => {
  useThemeKind("android");
  const { tokens } = env.theme;
  const pressed: string[] = [];
  const tree = draw(
    ChatsLayoutAndroid,
    frameProps(pressed, { selected: "group:g-family" }),
  );
  const [row] = nodes(tree, "TabRowView");
  expect(row?.props).toMatchObject({
    selectedKey: "group:g-family",
    containerColor: tokens.backgroundGrouped,
    selectedColor: tokens.foreground,
    unselectedColor: tokens.mutedForeground,
    badgeColor: tokens.primary,
    badgeContentColor: tokens.primaryForeground,
    edgePadding: 0,
  });
  expect(
    (row?.props.tabs as { key: string; label: string }[]).map((tab) => [
      tab.key,
      tab.label,
    ]),
  ).toEqual([
    ["all", "All"],
    ["group:g-family", "Family"],
    ["group:g-work", "Work"],
  ]);
  expect(
    (row?.props.tabs as { badge: string; description: string }[]).map((tab) => [
      tab.badge,
      tab.description,
    ]),
  ).toEqual([
    ["9", "All, 9 unread"],
    ["7", "Family, 7 unread"],
    ["1", "Work, 1 unread"],
  ]);
  (row?.props.onTabChosen as (event: unknown) => void)({
    nativeEvent: { key: "group:g-work" },
  });
  expect(pressed).toEqual(["select group:g-work"]);
  // A tab with no unread has no badge; the count caps as the badge does.
  const capped = draw(SpaceTabs, {
    tabs: [
      { key: "all", label: "All", count: 0 },
      { key: "g", label: "G", count: 1000 },
    ],
    selected: "all",
    onSelect: () => undefined,
    onNewSpace: () => undefined,
    surface: tokens.backgroundGrouped,
  });
  expect(
    (nodes(capped, "TabRowView")[0]?.props.tabs as { badge: string }[]).map(
      (tab) => tab.badge,
    ),
  ).toEqual(["", "99+"]);
});

test("the New Space button ends the tab row, a plus as on iOS (45d37e85), once its Material Symbol is drawn", async () => {
  useThemeKind("android");
  env.system.os = "android";
  try {
    await warmNativeSymbols(["add"], 24, env.theme.tokens.foreground);
    const pressed: string[] = [];
    const tree = draw(SpaceTabs, {
      tabs: TABS,
      selected: "all",
      onSelect: () => undefined,
      onNewSpace: () => pressed.push("new space"),
      surface: env.theme.tokens.backgroundGrouped,
    });
    const [row] = nodes(tree, "TabRowView");
    const [button] = nodes(row, "IconButton");
    expect(
      (button?.props.modifiers as { contentDescription?: string }[]).find(
        (modifier) => modifier.contentDescription !== undefined,
      )?.contentDescription,
    ).toBe("New Space");
    expect(
      String(
        (nodes(button, "ComposeIcon")[0]?.props.source as { uri: string }).uri,
      ),
    ).toContain("add");
    (button?.props.onClick as () => void)();
    expect(pressed).toEqual(["new space"]);
    // The row is in a host a tab row high, the width of the screen.
    expect(styleOf(nodes(tree, "ComposeHost")[0]!)).toMatchObject({
      width: "100%",
      minHeight: 48,
    });
  } finally {
    env.system.os = "ios";
  }
});

test("a search bar asked to focus before it is attached focuses as it attaches, once", async () => {
  const { useSearchBar } =
    await import("../../../packages/client/messenger/src/features/search/use-search-bar");
  let bar: ReturnType<typeof useSearchBar> | null = null;
  function Probe() {
    bar = useSearchBar({ focusOnAttach: false });
    return null;
  }
  draw(Probe, {});
  const focused: string[] = [];
  const commands = {
    focus: () => focused.push("focus"),
    blur: () => undefined,
    setText: () => undefined,
    cancelSearch: () => undefined,
    clearText: () => undefined,
    toggleCancelButton: () => undefined,
  };
  bar!.focus();
  expect(focused).toEqual([]);
  (bar!.ref as { current: unknown }).current = commands;
  expect(focused).toEqual(["focus"]);
  // Once attached, focus goes straight to the bar; a later attach does not focus again.
  bar!.focus();
  (bar!.ref as { current: unknown }).current = commands;
  expect(focused).toEqual(["focus", "focus"]);
});
