import { expect, test } from "bun:test";
import { ICONS } from "../../../packages/client/messenger/src/ui/icons";
import {
  createElement,
  decorations,
  draw,
  env,
  load,
  modifierOf,
  modifiersOf,
  nodes,
  pressable,
  styleOf,
  text,
  useThemeKind,
  type ThemeKind,
} from "./ui.support";

const ActionButton = await load("components/ActionButton.tsx", "ActionButton");

const KINDS: ThemeKind[] = ["ios", "ios-dark", "android", "android-dark"];
const noop = () => undefined;

// The round action with its name under it (the chat settings' Search and Open in app).

test("on iOS an action is one plain system button whose 56 pt circle is glass, with its name under it", () => {
  useThemeKind("ios-glass");
  const pressed: string[] = [];
  const tree = draw(ActionButton, {
    label: "Search",
    icon: "search",
    onPress: () => pressed.push("search"),
  });
  // The tile is 80 pt wide, which the host takes, and as tall as the circle and its label.
  expect(nodes(tree, "SwiftHost")[0]?.props).toMatchObject({
    matchContents: { vertical: true },
    style: [undefined, { width: 80 }],
  });
  const [button] = nodes(tree, "SwiftButton");
  expect(modifiersOf(button!)).toEqual([
    { $type: "buttonStyle", style: "plain" },
    { $type: "disabled", disabled: false },
    { $type: "accessibilityLabel", label: "Search" },
  ]);
  const [stack] = nodes(tree, "VStack");
  expect(stack?.props.spacing).toBe(6);
  expect(modifierOf(stack!, "frame")).toMatchObject({ width: 80 });
  // Only the circle is glass, and the glass answers touch.
  const [glyph] = nodes(tree, "SwiftImage");
  expect(glyph?.props.systemName).toBe("magnifyingglass");
  expect(modifierOf(glyph!, "frame")).toMatchObject({ width: 56, height: 56 });
  expect(modifierOf(glyph!, "font")).toMatchObject({
    size: 24,
    weight: "semibold",
  });
  expect(modifierOf(glyph!, "glassEffect")).toEqual({
    $type: "glassEffect",
    glass: { variant: "regular", interactive: true },
    shape: "circle",
  });
  expect(nodes(tree, "GlassView")).toHaveLength(0);
  // The label is a 13 pt semibold caption in the label colour, centred.
  const [label] = nodes(tree, "SwiftText");
  expect(modifierOf(label!, "font")).toMatchObject({
    textStyle: "footnote",
    weight: "semibold",
  });
  expect(modifierOf(label!, "foregroundStyle").style).toBe(
    env.theme.tokens.foreground,
  );
  expect(modifierOf(label!, "multilineTextAlignment").alignment).toBe("center");
  expect(text(tree)).toBe("Search");
  (button?.props.onPress as () => void)();
  expect(pressed).toEqual(["search"]);
});

test("a spoken label can say more than the visible one", () => {
  useThemeKind("ios-glass");
  const tree = draw(ActionButton, {
    label: "Open in app",
    accessibilityLabel: "Open WhatsApp",
    icon: "openInApp",
    onPress: noop,
  });
  expect(pressable(tree, "Open WhatsApp").props.accessibilityRole).toBe(
    "button",
  );
  expect(text(tree)).toBe("Open in app");
  expect(nodes(tree, "SwiftImage")[0]?.props.systemName).toBe(
    ICONS.openInApp.ios,
  );
});

test("on Android the circle is a tonal surface in a clickable column, and the whole tile takes the touch", () => {
  useThemeKind("android");
  const pressed: string[] = [];
  const tonal = draw(ActionButton, {
    label: "Search",
    icon: "search",
    onPress: () => pressed.push("search"),
  });
  expect(nodes(tonal, "GlassView")).toHaveLength(0);
  const [column] = nodes(tonal, "Column");
  expect(column?.props).toMatchObject({
    horizontalAlignment: "center",
    verticalArrangement: { spacedBy: 6 },
  });
  const types = modifiersOf(column!).map((modifier) => modifier.$type);
  expect(types).toEqual(["width", "semantics", "clickable"]);
  expect(modifierOf(column!, "width").width).toBe(80);
  expect(modifierOf(column!, "semantics").contentDescription).toBe("Search");
  (modifierOf(column!, "clickable").eventListener as () => void)();
  expect(pressed).toEqual(["search"]);
  // The circle is 56 dp, clipped to a circle and filled with the tonal colour.
  const circle = nodes(tonal, "Box")[1];
  expect(modifiersOf(circle!)).toEqual([
    { $type: "size", width: 56, height: 56 },
    { $type: "clip", shape: { type: "circle" } },
    { $type: "background", color: "#E8E8E8" },
  ]);
  expect(text(tonal)).toBe("Search");
  expect(nodes(tonal, "ComposeText")[0]?.props.color).toBe("#171717");
});

test("a disabled action is announced as disabled and fades its glyph and label", () => {
  useThemeKind("ios-glass");
  const tree = draw(ActionButton, {
    label: "Open in app",
    icon: "openInApp",
    disabled: true,
    onPress: noop,
  });
  expect(pressable(tree, "Open in app").props).toMatchObject({
    disabled: true,
    accessibilityState: { disabled: true },
  });
  const [glyph] = nodes(tree, "SwiftImage");
  expect(modifierOf(glyph!, "foregroundStyle").style).toBe(
    env.theme.tokens.subtle,
  );
  expect(modifierOf(glyph!, "glassEffect").glass).toMatchObject({
    interactive: false,
  });
  expect(
    modifierOf(nodes(tree, "SwiftText")[0]!, "foregroundStyle").style,
  ).toBe(env.theme.tokens.disabledForeground);
  useThemeKind("android");
  const android = draw(ActionButton, {
    label: "Open in app",
    icon: "openInApp",
    disabled: true,
    onPress: noop,
  });
  const types = modifiersOf(nodes(android, "Column")[0]!).map(
    (modifier) => modifier.$type,
  );
  expect(types).toEqual(["width", "semantics"]);
});

test("an action can hold its own content, and a placement, and never draws a shadow or border", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const tree = draw(ActionButton, {
      label: "Mark",
      onPress: noop,
      layout: { marginTop: 8 },
      children: createElement("View", { testID: "mark" }),
    });
    expect(decorations(tree)).toEqual([]);
    expect(nodes(tree, "SwiftButton")).toHaveLength(0);
    expect(
      nodes(tree, "View").some((node) => node.props.testID === "mark"),
    ).toBe(true);
    expect(styleOf(nodes(tree, "View")[0]!).marginTop).toBe(8);
    expect(pressable(tree, "Mark").props.accessibilityRole).toBe("button");
  }
  // On iOS the circle of such a tile is glass with the pressable under it.
  useThemeKind("ios");
  const glass = draw(ActionButton, {
    label: "Mark",
    onPress: noop,
    children: createElement("View", { testID: "mark" }),
  });
  expect(nodes(glass, "GlassView")[0]?.props.isInteractive).toBe(true);
});
