import { expect, mock, test } from "bun:test";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  createElement,
  env,
  everyNode,
  loadSource,
  modifierOf,
  mount,
  nodes,
  render,
  styleOf,
  text,
  useThemeKind,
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

test("on iOS Sort is the system menu on a Liquid Glass circle beside the scope, its symbol an icon button's size, its choices the system's checked toggles", () => {
  useThemeKind("ios");
  const { shown, calls } = header();
  const [menu] = nodes(shown.tree, "SwiftMenu");
  expect(modifierOf(menu!, "accessibilityLabel").label).toBe(
    "Sort results, Relevance",
  );
  expect(modifierOf(menu!, "buttonStyle").style).toBe("glass");
  expect(modifierOf(menu!, "buttonBorderShape").shape).toBe("circle");
  // The symbol is the menu's label element, at an icon button's glyph size (R3-31).
  const symbol = menu?.props.label as Parameters<typeof modifierOf>[0];
  expect(modifierOf(symbol, "font")).toMatchObject({
    size: env.theme.size.icon.button.glyph,
    weight: "semibold",
  });
  // The orders are the system's checked toggles (ui.md 6.7: the system checkmark, never a custom glyph).
  const options = nodes(menu, "Toggle");
  expect(options.map((node) => node.props.label)).toEqual([
    "Relevance",
    "Newest first",
    "Oldest first",
  ]);
  expect(options.map((node) => node.props.isOn)).toEqual([true, false, false]);
  (options[2]?.props.onIsOnChange as (on: boolean) => void)(true);
  expect(calls).toEqual(["sort oldest"]);
  // The label follows the order in use, and no coordinate is anywhere near it.
  const oldest = header({ ...STATE, sort: "oldest" });
  expect(
    modifierOf(nodes(oldest.shown.tree, "SwiftMenu")[0]!, "accessibilityLabel")
      .label,
  ).toBe("Sort results, Oldest first");
});

test("on Android the scope is Material's segmented button row and Sort is the Material module's menu that picks one order", async () => {
  useThemeKind("android");
  onAndroid();
  await warmNativeSymbols(["sort"], 24, env.theme.tokens.foreground);
  await warmNativeSymbols(["check"], 24, env.theme.tokens.foreground);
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
  // Sort is the Material module's menu (R3-32): Material anchors, opens and closes it, its picked order checked
  // in the selected state and every label in line.
  const [menu] = nodes(shown.tree, "MenuButtonView");
  expect(menu?.props.description).toBe("Sort results, Relevance");
  const items = menu?.props.items as { label: string; checked?: boolean }[];
  expect(items.map((item) => item.label)).toEqual([
    "Relevance",
    "Newest first",
    "Oldest first",
  ]);
  expect(items.map((item) => item.checked)).toEqual([true, false, false]);
  (menu?.props.onItemChosen as (event: unknown) => void)({
    nativeEvent: { key: "newest" },
  });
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
