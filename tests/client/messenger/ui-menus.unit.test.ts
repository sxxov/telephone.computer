import { expect, test } from "bun:test";
import {
  MENU,
  menuItemCorners,
} from "../../../packages/client/messenger/src/ui/theme/expressive";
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

// The kit's menus in M3 Expressive on Android (ui.md 1.10, DR-13): a large
// (16) container in surfaceContainerLow with the level 2 shadow, items extra
// small (4) with the first and last medium (12) at the outside, and a selected
// item medium (12) all round. The system menu on iOS.

const { warmNativeSymbols } =
  await import("../../../packages/client/messenger/src/ui/symbols");
const SelectMenu = await load("components/SelectMenu.tsx", "SelectMenu");
const OverflowMenu = await load("components/OverflowMenu.tsx", "OverflowMenu");

const corners = (top: number, bottom: number) => ({
  topStart: top,
  topEnd: top,
  bottomStart: bottom,
  bottomEnd: bottom,
});

/** A modifier of a node by its type, or undefined. */
const find = (node: r<Node>, type: string): Modifier | undefined =>
  modifiersOf(node).find((modifier) => modifier.$type === type);

/** The corners an item is clipped to. */
const clipOf = (node: r<Node>) =>
  (find(node, "clip")?.shape as { corners: unknown } | undefined)?.corners;

/** The menu's own container: the inner column inside the menu's items. */
function container(tree: unknown): Node {
  const [items] = nodes(tree, "DropdownMenu.Items");
  const columns = nodes(items, "Column");
  const inner = columns.find((column) => find(column, "background"));
  if (inner === undefined) throw new Error("No menu container");
  return inner;
}

const ITEMS = [
  { key: "reply", label: "Reply" },
  { key: "select", label: "Select text" },
  { key: "info", label: "Message info" },
];

test("an item's corners are medium at the container's outside and when selected, extra small between items", () => {
  expect(menuItemCorners({ index: 0, count: 3 }, false)).toEqual(
    corners(12, 4),
  );
  expect(menuItemCorners({ index: 1, count: 3 }, false)).toEqual(corners(4, 4));
  expect(menuItemCorners({ index: 2, count: 3 }, false)).toEqual(
    corners(4, 12),
  );
  expect(menuItemCorners({ index: 0, count: 1 }, false)).toEqual(
    corners(12, 12),
  );
  expect(menuItemCorners({ index: 1, count: 3 }, true)).toEqual(
    corners(12, 12),
  );
  expect(MENU).toMatchObject({ container: 16, padding: 4 });
});

test("the select menu on Android draws M3 Expressive's container inside a Compose menu that draws none of its own", () => {
  useThemeKind("android");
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
  expect(nodes(tree, "DropdownMenu")[0]?.props).toMatchObject({
    color: "transparent",
    shadowElevation: 0,
  });
  const box = container(tree);
  const shadows = modifiersOf(box).filter(
    (modifier) => modifier.$type === "dropShadow",
  );
  // M3's level 2: a key shadow and an ambient one, in the container's shape.
  expect(shadows).toEqual([
    expect.objectContaining({ radius: 2, offsetY: 1, alpha: 0.3 }),
    expect.objectContaining({ radius: 6, spread: 2, offsetY: 2, alpha: 0.15 }),
  ]);
  expect(find(box, "clip")?.shape).toEqual({
    type: "roundedCorner",
    corners: 16,
  });
  expect(find(box, "background")).toMatchObject({ color: "#F4F4F4" });
  expect(find(box, "padding")).toMatchObject({
    start: 4,
    top: 4,
    end: 4,
    bottom: 4,
  });
  // The chosen item is medium all round in tertiaryContainer; the others take their place's corners.
  const items = nodes(tree, "DropdownMenuItem");
  expect(items.map(clipOf)).toEqual([
    corners(12, 4),
    corners(12, 12),
    corners(4, 12),
  ]);
  expect(find(items[1]!, "background")).toMatchObject({ color: "#DCDCDC" });
  expect(find(items[0]!, "background")).toBeUndefined();
});

test("the overflow menu on Android is the kit's: the more button, then the actions as bodyLarge text in the expressive container", async () => {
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
  const menu = nodes(shown.tree, "DropdownMenu")[0]!;
  expect(menu.props).toMatchObject({
    color: "transparent",
    shadowElevation: 0,
    expanded: false,
  });
  // In the top app bar, which hosts Compose already: no host of its own.
  expect(nodes(shown.tree, "ComposeHost")).toHaveLength(0);
  const [button] = nodes(menu, "IconButton");
  expect(find(button!, "semantics")).toMatchObject({
    contentDescription: "More actions",
  });
  expect(nodes(button, "ComposeIcon")[0]?.props).toMatchObject({
    size: 24,
    tint: "#171717",
  });
  (button?.props.onClick as () => void)();
  shown.update(props);
  expect(nodes(shown.tree, "DropdownMenu")[0]?.props.expanded).toBe(true);
  const items = nodes(shown.tree, "DropdownMenuItem");
  expect(items.map((item) => text(item))).toEqual([
    "Reply",
    "Select text",
    "Message info",
  ]);
  expect(nodes(items[0], "ComposeText")[0]?.props.style).toEqual({
    typography: "bodyLarge",
  });
  expect(items.map(clipOf)).toEqual([
    corners(12, 4),
    corners(4, 4),
    corners(4, 12),
  ]);
  expect(find(container(shown.tree), "background")).toMatchObject({
    color: "#F4F4F4",
  });
  (items[1]?.props.onClick as () => void)();
  shown.update(props);
  expect(chosen).toEqual(["select"]);
  expect(nodes(shown.tree, "DropdownMenu")[0]?.props.expanded).toBe(false);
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
