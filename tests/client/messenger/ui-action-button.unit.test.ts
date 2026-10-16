import { expect, test } from "bun:test";
import {
  createElement,
  decorations,
  draw,
  load,
  nodes,
  pressable,
  pressedStyle,
  styleOf,
  text,
  useThemeKind,
  type ThemeKind,
} from "./ui.support";

const ActionButton = await load("components/ActionButton.tsx", "ActionButton");

const KINDS: ThemeKind[] = ["ios-glass", "ios-opaque", "android"];
const noop = () => undefined;

// The round action with its name under it (the chat settings' Search and Open in app).

test("an action is a 56 pt glass circle on iOS with its name under it, and the whole tile takes the touch", () => {
  useThemeKind("ios-glass");
  const pressed: string[] = [];
  const tree = draw(ActionButton, {
    label: "Search",
    icon: "search",
    onPress: () => pressed.push("search"),
  });
  const button = pressable(tree, "Search");
  expect(button.props).toMatchObject({
    accessibilityRole: "button",
    accessibilityState: { disabled: false },
    disabled: false,
  });
  expect(styleOf(button)).toMatchObject({
    width: 80,
    alignItems: "center",
    gap: 6,
  });
  expect(nodes(tree, "GlassView")).toHaveLength(1);
  expect(nodes(tree, "GlassView")[0]?.props.isInteractive).toBe(true);
  const [face] = nodes(tree, "View").filter(
    (node) => styleOf(node).width === 56,
  );
  expect(styleOf(face!)).toMatchObject({ width: 56, height: 56 });
  expect(nodes(tree, "Lucide:Search")[0]?.props.size).toBe(24);
  expect(text(tree)).toBe("Search");
  // The label is a 13 pt semibold caption in the label colour.
  const [label] = nodes(tree, "Text");
  expect(styleOf(label!)).toMatchObject({
    fontSize: 13,
    fontWeight: "600",
    color: "#000000",
    textAlign: "center",
  });
  // The tile is 80 pt wide and holds a 56 pt circle above its label, so it is well past a 44 pt target.
  expect(Number(styleOf(button).width)).toBeGreaterThanOrEqual(44);
  expect(Number(styleOf(face!).height)).toBeGreaterThanOrEqual(44);
  expect(pressedStyle(button).opacity).toBe(0.6);
  (button.props.onPress as () => void)();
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
  expect(nodes(tree, "Lucide:ArrowUpRight")).toHaveLength(1);
});

test("on Android and with Reduce Transparency the circle is an opaque tonal or floating surface", () => {
  useThemeKind("android");
  const tonal = draw(ActionButton, {
    label: "Search",
    icon: "search",
    onPress: noop,
  });
  expect(nodes(tonal, "GlassView")).toHaveLength(0);
  const circle = nodes(tonal, "View").find(
    (node) => styleOf(node).borderRadius === 28,
  );
  expect(styleOf(circle!).backgroundColor).toBe("#CDE7EA");
  expect(Number(styleOf(circle!).borderRadius) * 2).toBeGreaterThanOrEqual(44);
  useThemeKind("ios-opaque");
  const opaque = draw(ActionButton, {
    label: "Search",
    icon: "search",
    onPress: noop,
  });
  expect(nodes(opaque, "GlassView")).toHaveLength(0);
  const floating = nodes(opaque, "View").find(
    (node) => styleOf(node).borderTopLeftRadius === 28,
  );
  expect(styleOf(floating!).backgroundColor).toBe("#E5E5EA");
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
  expect(nodes(tree, "Lucide:ArrowUpRight")[0]?.props.color).toBe(
    "rgba(60,60,67,0.30)",
  );
  expect(styleOf(nodes(tree, "Text")[0]!).color).toBe("rgba(60,60,67,0.60)");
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
    expect(nodes(tree, "Lucide:Ellipsis")).toHaveLength(0);
    expect(
      nodes(tree, "View").some((node) => node.props.testID === "mark"),
    ).toBe(true);
    expect(styleOf(nodes(tree, "View")[0]!).marginTop).toBe(8);
  }
});
