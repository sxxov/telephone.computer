import { expect, test } from "bun:test";
import {
  createElement,
  decorations,
  draw,
  env,
  load,
  nodes,
  styleOf,
  text,
  touchHeight,
  useThemeKind,
  type Node,
} from "./ui.support";

const ActionMenu = await load("components/ActionMenu.tsx", "ActionMenu");
const ActionRow = await load("components/ActionRow.tsx", "ActionRow");
const GlassSurface = await load("components/GlassSurface.tsx", "GlassSurface");
const PillButton = await load("components/PillButton.tsx", "PillButton");
const BottomSheet = await load("components/BottomSheet.tsx", "BottomSheet");

// The long-press menu's primitives: a glass group of action rows, the backdrop
// that blurs and dims, the filled pill button, and the sheet's reported height.

const noop = () => undefined;

/** Calls a handler a node was given. */
function call(node: r<Node>, name: string, ...args: readonly unknown[]): void {
  const handler = node.props[name];
  if (typeof handler !== "function") throw new Error(`No ${name} handler`);
  (handler as (...values: readonly unknown[]) => void)(...args);
}

function row(props: r<Record<string, unknown>>) {
  return draw(ActionRow, { label: "Reply", onPress: noop, ...props });
}

/** What an action row holds, in order. */
function slots(tree: unknown): Node[] {
  const [press] = nodes(tree, "Pressable");
  return (press?.props.children as unknown[])
    .flat()
    .filter((child) => typeof child === "object" && child !== null) as Node[];
}

test("an action row is 44 pt, a 17 pt label and its glyph at the trailing side on iOS", () => {
  useThemeKind("ios-glass");
  const tree = row({ icon: "reply" });
  const [press] = nodes(tree, "Pressable");
  expect(press?.props).toMatchObject({
    accessibilityRole: "menuitem",
    accessibilityLabel: "Reply",
  });
  expect(touchHeight(press!)).toBe(44);
  expect(styleOf(press!)).toMatchObject({
    flexDirection: "row",
    alignItems: "center",
  });
  const [label, glyph] = slots(tree);
  expect(styleOf(nodes(label, "Text")[0]!)).toMatchObject({ fontSize: 17 });
  expect(nodes(glyph!, "Lucide:Reply")).toHaveLength(1);
  expect(slots(tree)).toHaveLength(2);
});

test("on Android the glyph leads the label, as a Material menu item's does", () => {
  useThemeKind("android");
  const [glyph, label] = slots(row({ icon: "reply" }));
  expect(nodes(glyph!, "Lucide:Reply")).toHaveLength(1);
  expect(text(label)).toBe("Reply");
});

test("the tint action is semibold tint, the destructive one is red, the rest are the label colour", () => {
  useThemeKind("ios-glass");
  const colorOf = (tone: string) => {
    const label = nodes(row({ tone }), "Text")[0]!;
    return styleOf(label).color;
  };
  expect(colorOf("tint")).toBe(env.theme.colors.tint);
  expect(colorOf("destructive")).toBe(env.theme.colors.destructive);
  expect(colorOf("default")).toBe(env.theme.colors.label);
  expect(styleOf(nodes(row({ tone: "tint" }), "Text")[0]!).fontWeight).toBe(
    "600",
  );
});

test("a row with a chip keeps its text to one line, shows the chip and a chevron, and is a little taller", () => {
  useThemeKind("ios-glass");
  const tree = row({
    label: "Ah Ma's clinic check-up is every second Saturday",
    chip: { label: "Yours", tone: "tint" },
    chevron: true,
  });
  const [press] = nodes(tree, "Pressable");
  expect(press?.props.accessibilityLabel).toBe(
    "Ah Ma's clinic check-up is every second Saturday. Yours",
  );
  expect(touchHeight(press!)).toBe(48);
  expect(nodes(tree, "Text")[0]?.props.numberOfLines).toBe(1);
  expect(text(tree)).toContain("Yours");
  expect(nodes(tree, "Lucide:ChevronRight")).toHaveLength(1);
});

test("a row takes a screen reader's own words and hint, and a press", () => {
  useThemeKind("ios-glass");
  const calls: string[] = [];
  const tree = row({
    onPress: () => calls.push("press"),
    accessibilityLabel: "Memory: clinic. Yours. Show sources",
    accessibilityHint: "Opens where it came from",
  });
  const press = nodes(tree, "Pressable")[0]!;
  expect(press.props).toMatchObject({
    accessibilityLabel: "Memory: clinic. Yours. Show sources",
    accessibilityHint: "Opens where it came from",
  });
  call(press, "onPress");
  expect(calls).toEqual(["press"]);
});

function group(children: unknown, props: r<Record<string, unknown>> = {}) {
  return draw(ActionMenu, { label: "Message actions", children, ...props });
}

test("the iOS group is one glass surface whose rows are divided by hairlines inset from the sides", () => {
  useThemeKind("ios-glass");
  const tree = group([
    createElement("View", { key: "a", testID: "a" }),
    createElement("View", { key: "b", testID: "b" }),
    createElement("View", { key: "c", testID: "c" }),
  ]);
  expect(nodes(tree, "GlassView")).toHaveLength(1);
  const menu = nodes(tree, "View").find(
    (node) => node.props.accessibilityRole === "menu",
  )!;
  expect(menu.props.accessibilityLabel).toBe("Message actions");
  const lines = nodes(tree, "View").filter(
    (node) => styleOf(node).height === 1 && styleOf(node).left === 16,
  );
  expect(lines).toHaveLength(2);
  expect(styleOf(lines[0]!)).toMatchObject({
    right: 16,
    backgroundColor: env.theme.colors.separator,
  });
  expect(decorations(tree)).toEqual([]);
});

test("Android draws a flat menu surface with no dividers", () => {
  useThemeKind("android");
  const tree = group([
    createElement("View", { key: "a", testID: "a" }),
    createElement("View", { key: "b", testID: "b" }),
  ]);
  expect(nodes(tree, "GlassView")).toHaveLength(0);
  expect(
    nodes(tree, "View").filter((node) => styleOf(node).height === 1),
  ).toHaveLength(0);
  expect(
    nodes(tree, "View").some(
      (node) => styleOf(node).backgroundColor === "#EFF5F6",
    ),
  ).toBe(true);
});

test("a titled group names its section in the secondary label, as a heading", () => {
  useThemeKind("ios-glass");
  const tree = group([createElement("View", { key: "a" })], {
    title: "Memories",
    label: "Memories",
  });
  const title = nodes(tree, "Text")[0] as Node;
  expect(text(title)).toBe("Memories");
  expect(title.props.accessibilityRole).toBe("header");
  expect(styleOf(title)).toMatchObject({ fontSize: 13 });
});

test("a backdrop blurs and dims: glass tinted with the scrim, or the scrim alone without glass", () => {
  const fill = {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
  };
  useThemeKind("ios-glass");
  const glass = draw(GlassSurface, {
    tone: "backdrop",
    radius: 0,
    layout: fill,
  });
  expect(nodes(glass, "GlassView")[0]?.props).toMatchObject({
    tintColor: env.theme.tokens.scrim,
    glassEffectStyle: "regular",
    pointerEvents: "none",
  });
  expect(styleOf(nodes(glass, "View")[0]!)).toMatchObject(fill);
  for (const kind of ["android", "android-dark"] as const) {
    useThemeKind(kind);
    const flat = draw(GlassSurface, {
      tone: "backdrop",
      radius: 0,
      layout: fill,
    });
    expect(nodes(flat, "GlassView")).toHaveLength(0);
    expect(styleOf(nodes(flat, "View")[0]!)).toMatchObject({
      ...fill,
      backgroundColor: env.theme.tokens.scrim,
    });
  }
});

test("the filled pill is a 36 pt tint glass capsule with a white label, and Material's 40 pt filled button on Android", () => {
  useThemeKind("ios-glass");
  const tree = draw(PillButton, {
    variant: "filled",
    label: "Refine",
    onPress: noop,
  });
  expect(nodes(tree, "GlassView")[0]?.props.tintColor).toBe(
    env.theme.tokens.primaryGlass,
  );
  const press = nodes(tree, "Pressable")[0]!;
  expect(styleOf(press)).toMatchObject({ height: 36, borderRadius: 18 });
  expect(touchHeight(press)).toBe(44);
  expect(styleOf(nodes(tree, "Text")[0]!).color).toBe(env.theme.colors.onTint);
  useThemeKind("android");
  const android = draw(PillButton, {
    variant: "filled",
    label: "Refine",
    onPress: noop,
  });
  expect(styleOf(nodes(android, "Pressable")[0]!)).toMatchObject({
    height: 40,
  });
  expect(
    nodes(android, "View").some(
      (node) => styleOf(node).backgroundColor === "#006971",
    ),
  ).toBe(true);
});

test("a disabled filled pill is the faint pill, not a tint capsule that cannot be pressed", () => {
  useThemeKind("ios-glass");
  const tree = draw(PillButton, {
    variant: "filled",
    label: "Refine",
    disabled: true,
    onPress: noop,
  });
  expect(nodes(tree, "GlassView")[0]?.props.tintColor).toBe(
    env.theme.tokens.primaryGlassSoft,
  );
  expect(nodes(tree, "Pressable")[0]?.props.disabled).toBe(true);
});

test("a sheet reports its height once it is laid out, so the screen behind can make room", () => {
  useThemeKind("ios-glass");
  const heights: number[] = [];
  const tree = draw(BottomSheet, {
    visible: true,
    label: "Reply suggestions",
    onClose: noop,
    onHeight: (height: number) => heights.push(height),
    children: createElement("View", { testID: "content" }),
  });
  const [placement] = nodes(tree, "View");
  call(placement!, "onLayout", { nativeEvent: { layout: { height: 464 } } });
  expect(heights).toEqual([464]);
  // A sheet without a listener still lays out.
  const quiet = draw(BottomSheet, {
    visible: true,
    label: "Search",
    onClose: noop,
    children: createElement("View", { testID: "content" }),
  });
  call(nodes(quiet, "View")[0]!, "onLayout", {
    nativeEvent: { layout: { height: 100 } },
  });
});
