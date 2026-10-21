import { expect, test } from "bun:test";
import {
  draw,
  env,
  load,
  mount,
  modifierOf,
  modifiersOf,
  nodes,
  render,
  text,
  useThemeKind,
  type Modifier,
  type Node,
} from "./ui.support";

// The kit's menu presets: M3 Expressive's menu from the Material module on
// Android (ui.md 1.10; UL-14 retired the hand-drawn container whose shadow the
// popup clipped, R3-32), the system menu on iOS.

const { warmNativeSymbols } =
  await import("../../../packages/client/messenger/src/ui/symbols");
const SelectMenu = await load("components/SelectMenu.tsx", "SelectMenu");
const OverflowMenu = await load("components/OverflowMenu.tsx", "OverflowMenu");

/** A modifier of a node by its type, or undefined. */
const find = (node: r<Node>, type: string): Modifier | undefined =>
  modifiersOf(node).find((modifier) => modifier.$type === type);

const ITEMS = [
  { key: "reply", label: "Reply" },
  { key: "select", label: "Select text" },
  { key: "info", label: "Message info" },
];

test("the select menu on Android is the Material module's menu: no hand-drawn container, no shadow the popup could clip (R3-32)", async () => {
  useThemeKind("android");
  env.system.os = "android";
  await warmNativeSymbols(["sort", "check"], 24, env.theme.tokens.foreground);
  const tree = draw(SelectMenu, {
    icon: "sort",
    label: "Sort results",
    options: [
      { key: "relevance", label: "Relevance" },
      { key: "newest", label: "Newest first" },
      { key: "oldest", label: "Oldest first" },
    ],
    selected: "newest",
    onSelect: () => undefined,
  });
  env.system.os = "ios";
  expect(nodes(tree, "DropdownMenu")).toHaveLength(0);
  const drawn = (value: unknown): Node[] =>
    nodes(value, "Column").filter((column) => find(column, "dropShadow"));
  expect(drawn(tree)).toHaveLength(0);
  // A menu is a modal surface (ui-library.md §5.5); Material draws its own level 2 shadow inside its popup.
  expect(nodes(tree, "MenuButtonView")[0]?.props).toMatchObject({
    containerColor: env.theme.color.surface.modal.base,
    selectedContainerColor: env.theme.color.state.selected,
  });
});

test("the overflow menu on Android is Compose's own expressive menu (26ce8142): the more button anchors DropdownMenuPopup, the items in its group, popover colours", async () => {
  useThemeKind("android");
  // Material Symbols are drawn to images on Android only.
  env.system.os = "android";
  await warmNativeSymbols(["kebab"], 24, env.theme.tokens.foreground);
  const chosen: string[] = [];
  const props = {
    label: "More actions",
    items: ITEMS,
    onSelect: (key: string) => chosen.push(key),
    inBar: true,
  };
  const shown = mount(OverflowMenu, props);
  // No hand-built popup: the native view opens, places and animates the menu itself.
  expect(nodes(shown.tree, "DropdownMenu")).toHaveLength(0);
  const menu = nodes(shown.tree, "MenuButtonView")[0]!;
  expect(menu.props).toMatchObject({
    description: "More actions",
    items: ITEMS,
    containerColor: env.theme.tokens.popover,
    contentColor: env.theme.tokens.foreground,
  });
  // In the top app bar, which hosts Compose already: no host of its own.
  expect(nodes(shown.tree, "ComposeHost")).toHaveLength(0);
  expect(nodes(menu, "ComposeIcon")[0]?.props).toMatchObject({
    size: 24,
    tint: "#171717",
  });
  (menu.props.onItemChosen as (event: unknown) => void)({
    nativeEvent: { key: "select" },
  });
  expect(chosen).toEqual(["select"]);
  // Outside the bar it has a host of its own, a touch target high; with no actions it is left out.
  const hosted = draw(OverflowMenu, { ...props, inBar: false });
  expect(nodes(hosted, "ComposeHost")).toHaveLength(1);
  expect(draw(OverflowMenu, { ...props, items: [] })).toBeNull();
  env.system.os = "ios";
});

test("the overflow menu on iOS is the system menu on a glass button with the ellipsis", () => {
  useThemeKind("ios");
  const chosen: string[] = [];
  const tree = draw(OverflowMenu, {
    label: "More actions",
    items: ITEMS,
    onSelect: (key: string) => chosen.push(key),
  });
  const [menu] = nodes(tree, "SwiftMenu");
  expect(modifierOf(menu!, "accessibilityLabel").label).toBe("More actions");
  expect(modifierOf(menu!, "buttonStyle").style).toBe("glass");
  expect(
    nodes(render(menu?.props.label), "SwiftImage")[0]?.props.systemName,
  ).toBe("ellipsis");
  const buttons = nodes(menu, "SwiftButton");
  expect(buttons.map((button) => button.props.label)).toEqual([
    "Reply",
    "Select text",
    "Message info",
  ]);
  (buttons[2]?.props.onPress as () => void)();
  expect(chosen).toEqual(["info"]);
});
