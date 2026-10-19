import { expect, mock, test } from "bun:test";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  createElement,
  env,
  everyNode,
  loadSource,
  modifierOf,
  modifiersOf,
  mount,
  nodes,
  pressable,
  render,
  styleOf,
  text,
  useThemeKind,
  type Node,
} from "./ui.support";
// After `ui.support`, before any component: the native menus and forms.
import { onAndroid, onIos } from "./search-native.support";

// The scope and sort controls under the search bar (ui.md 3.6): the platform's
// segmented control, and the platform's menu on the Sort button.

const { warmNativeSymbols } =
  await import("../../../packages/client/messenger/src/ui/symbols");
const SearchHeader = await loadSource(
  "features/search/components/SearchHeader.tsx",
  "SearchHeader",
);
// FlashList does not load outside the app; the results' list is a host element here.
await mock.module(
  realpathSync(
    Bun.resolveSync(
      "@shopify/flash-list",
      fileURLToPath(
        new URL(
          "../../../packages/client/messenger/src/features/search/components/SearchList.tsx",
          import.meta.url,
        ),
      ),
    ),
  ),
  () => ({ FlashList: "FlashList" }),
);
const searchResults = await loadSource(
  "features/search/components/SearchResults.tsx",
  "SearchResults",
);
const SortMenu = await loadSource(
  "features/search/components/SortMenu.tsx",
  "SortMenu",
);

const STATE = { draft: "", query: "", tab: "all", sort: "relevance" };

function header(state: r<Record<string, unknown>> = STATE) {
  const calls: string[] = [];
  const shown = mount(SearchHeader, {
    state,
    onTab: (tab: string) => calls.push(`tab ${tab}`),
    onSort: (sort: string) => calls.push(`sort ${sort}`),
  });
  return { shown, calls };
}

test("on iOS the scope is a segmented picker under the bar, All, Messages and Memories, and choosing one reports it", () => {
  useThemeKind("ios");
  const { shown, calls } = header({ ...STATE, tab: "messages" });
  const [picker] = nodes(shown.tree, "Picker");
  expect(picker?.props.selection).toBe("messages");
  expect(modifierOf(picker!, "pickerStyle").style).toBe("segmented");
  const options = nodes(picker, "Pressable").filter(
    (node) => node.props.accessibilityRole === "radio",
  );
  expect(options.map((node) => node.props.accessibilityLabel)).toEqual([
    "All",
    "Messages",
    "Memories",
  ]);
  expect(options.map((node) => node.props.accessibilityState)).toEqual([
    { checked: false },
    { checked: true },
    { checked: false },
  ]);
  (options[2]?.props.onPress as () => void)();
  expect(calls).toEqual(["tab memories"]);
  // The control takes the room the Sort button leaves.
  expect(
    nodes(shown.tree, "SwiftHost").some((host) => styleOf(host).flex === 1),
  ).toBe(true);
});

test("on iOS Sort is the system menu on a Liquid Glass circle beside the scope, its symbol a bar button's size, its choices an inline picker that marks the chosen order", () => {
  useThemeKind("ios");
  const { shown, calls } = header();
  const [menu] = nodes(shown.tree, "SwiftMenu");
  expect(modifierOf(menu!, "accessibilityLabel").label).toBe(
    "Sort results, Relevance",
  );
  expect(modifierOf(menu!, "buttonStyle").style).toBe("glass");
  expect(modifierOf(menu!, "buttonBorderShape").shape).toBe("circle");
  // The symbol is the menu's label element.
  const symbol = menu?.props.label as Parameters<typeof modifierOf>[0];
  expect(modifierOf(symbol, "font")).toMatchObject({
    textStyle: "body",
    weight: "medium",
  });
  const [picker] = nodes(menu, "Picker");
  expect(picker?.props.selection).toBe("relevance");
  expect(modifierOf(picker!, "pickerStyle").style).toBe("inline");
  const options = nodes(menu, "Pressable").filter(
    (node) => node.props.accessibilityRole === "radio",
  );
  expect(options.map((node) => node.props.accessibilityLabel)).toEqual([
    "Relevance",
    "Newest first",
    "Oldest first",
  ]);
  expect(options.map((node) => node.props.accessibilityState)).toEqual([
    { checked: true },
    { checked: false },
    { checked: false },
  ]);
  (options[2]?.props.onPress as () => void)();
  expect(calls).toEqual(["sort oldest"]);
  // The label follows the order in use, and no coordinate is anywhere near it.
  const oldest = header({ ...STATE, sort: "oldest" });
  expect(
    modifierOf(nodes(oldest.shown.tree, "SwiftMenu")[0]!, "accessibilityLabel")
      .label,
  ).toBe("Sort results, Oldest first");
});

test("on Android the scope is Material's segmented button row and Sort drops a menu that closes when an order is chosen", async () => {
  useThemeKind("android");
  onAndroid();
  await warmNativeSymbols(["sort"], 24, env.theme.tokens.foreground);
  await warmNativeSymbols(["check"], 20, env.theme.tokens.accentForeground);
  const { shown, calls } = header({ ...STATE, tab: "memories" });
  const [row] = nodes(shown.tree, "SegmentedButtonRow");
  expect(row).toBeDefined();
  const segments = nodes(shown.tree, "SegmentedButton");
  expect(segments.map((segment) => text(segment))).toEqual([
    "All",
    "Messages",
    "Memories",
  ]);
  expect(segments.map((segment) => segment.props.selected)).toEqual([
    false,
    false,
    true,
  ]);
  (segments[1]?.props.onClick as () => void)();
  expect(calls).toEqual(["tab messages"]);
  // The sort button is a 48 dp icon button; its menu is closed until it is pressed.
  const button = pressable(shown.tree, "Sort results, Relevance");
  expect(nodes(button.props.native as Node, "ComposeIcon")).toHaveLength(1);
  const closed = nodes(shown.tree, "ComposeDropdownMenu")[0]!;
  expect(closed.props.expanded).toBe(false);
  (button.props.onPress as () => void)();
  shown.update({
    state: { ...STATE, tab: "memories" },
    onTab: () => undefined,
    onSort: (sort: string) => calls.push(`sort ${sort}`),
  });
  const open = nodes(shown.tree, "ComposeDropdownMenu")[0]!;
  expect(open.props.expanded).toBe(true);
  const items = nodes(open, "ComposeMenuItem");
  expect(items.map((item) => text(item))).toEqual([
    "Relevance",
    "Newest first",
    "Oldest first",
  ]);
  // M3 Expressive's menu that picks one (12555f44, the kit's SelectMenu): the
  // chosen order leads with a check in tertiaryContainer with the medium
  // shape; the others keep the same leading space, so every label lines up.
  expect(
    items.map((item) => nodes(item, "ComposeMenuItem.TrailingIcon").length),
  ).toEqual([0, 0, 0]);
  const leading = items.map(
    (item) => nodes(item, "ComposeMenuItem.LeadingIcon")[0],
  );
  expect(leading.map((slot) => nodes(slot, "ComposeIcon").length)).toEqual([
    1, 0, 0,
  ]);
  expect(leading.map((slot) => nodes(slot, "ComposeSpacer").length)).toEqual([
    0, 1, 1,
  ]);
  const fills = items.map((item) =>
    modifiersOf(item)
      .filter((one) => one.$type === "background")
      .map((one) => one.color),
  );
  expect(fills).toEqual([[env.theme.tokens.container], [], []]);
  // The items take M3 Expressive's menu corners (DR-13): the chosen one medium all round, the others extra small
  // between items and medium at the container's outside.
  const corners = (top: number, bottom: number) => ({
    type: "roundedCorner",
    corners: {
      topStart: top,
      topEnd: top,
      bottomStart: bottom,
      bottomEnd: bottom,
    },
  });
  expect(
    items.map(
      (item) => modifiersOf(item).find((one) => one.$type === "clip")?.shape,
    ),
  ).toEqual([corners(12, 12), corners(4, 4), corners(4, 12)]);
  (items[1]?.props.onClick as () => void)();
  expect(calls).toEqual(["tab messages", "sort newest"]);
  onIos();
});

test("the sort menu is the platform's: no overlay measured by hand and no custom menu is left", () => {
  useThemeKind("ios");
  const tree = render(
    createElement(SortMenu, { selected: "newest", onSelect: () => undefined }),
  );
  expect(nodes(tree, "Modal")).toHaveLength(0);
  expect(nodes(tree, "SwiftMenu")).toHaveLength(1);
});

test("on Android the results take Google's Settings look: the grouped page under lighter segments; iOS keeps its grouped background", () => {
  const SearchResults = searchResults;
  const props = {
    search: {
      state: STATE,
      items: [],
      tab: () => undefined,
      sort: () => undefined,
      restore: () => undefined,
      showAllRecents: () => undefined,
      viewAll: () => undefined,
      note: () => undefined,
      onEndReached: undefined,
    },
    bar: { setText: () => undefined },
    go: { openMessage: () => undefined, openSources: () => undefined },
  };
  const pageOf = () => {
    const tree = render(createElement(SearchResults, props));
    const [provider] = everyNode(tree).filter(
      (node) =>
        typeof node.type === "object" &&
        node.type !== null &&
        "_currentValue" in (node.type as object),
    );
    const [page] = nodes(tree, "View");
    return {
      look: provider?.props.value,
      colour: styleOf(page!).backgroundColor,
    };
  };
  useThemeKind("android");
  onAndroid();
  expect(pageOf()).toEqual({
    look: "grouped",
    colour: env.theme.tokens.backgroundGrouped,
  });
  onIos();
  useThemeKind("ios");
  expect(pageOf()).toEqual({
    look: "page",
    colour: env.theme.tokens.background,
  });
});
