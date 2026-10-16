import { expect, test } from "bun:test";
import {
  createElement,
  decorations,
  draw,
  env,
  load,
  nodes,
  pressable,
  pressedStyle,
  styleOf,
  text,
  touchHeight,
  useThemeKind,
  type ThemeKind,
} from "./ui.support";

const Icon = await load("components/Icon.tsx", "Icon");
const Text = await load("components/Text.tsx", "Text");
const GlassSurface = await load("components/GlassSurface.tsx", "GlassSurface");
const PrimaryButton = await load(
  "components/PrimaryButton.tsx",
  "PrimaryButton",
);
const SecondaryButton = await load(
  "components/SecondaryButton.tsx",
  "SecondaryButton",
);
const GlassIconButton = await load(
  "components/GlassIconButton.tsx",
  "GlassIconButton",
);
const SearchCapsule = await load(
  "components/SearchCapsule.tsx",
  "SearchCapsule",
);

const KINDS: ThemeKind[] = ["ios-glass", "ios-opaque", "android"];
const noop = () => undefined;

test("an icon is a Lucide glyph picked by meaning, in the theme's colour at the design's stroke", () => {
  useThemeKind("ios-glass");
  for (const [name, lucide] of [
    ["search", "Search"],
    ["clear", "CircleX"],
    ["kebab", "EllipsisVertical"],
    ["insert", "CornerUpLeft"],
    ["memory", "Sparkle"],
    ["wand", "WandSparkles"],
    ["newGroup", "LayersPlus"],
    ["trash", "Trash2"],
    ["back", "ChevronLeft"],
    ["send", "ArrowUp"],
  ] as const)
    expect(nodes(draw(Icon, { name }), `Lucide:${lucide}`)).toHaveLength(1);
  const [glyph] = nodes(draw(Icon, { name: "search" }), "Lucide:Search");
  expect(glyph?.props).toMatchObject({
    size: 22,
    strokeWidth: 1.75,
    color: "#000000",
  });
  useThemeKind("android");
  const [android] = nodes(
    draw(Icon, { name: "search", color: "tint" }),
    "Lucide:Search",
  );
  expect(android?.props.color).toBe("#006971");
});

test("an icon is hidden from screen readers unless it is given a label", () => {
  useThemeKind("ios-glass");
  const [decor] = nodes(draw(Icon, { name: "info" }), "View");
  expect(decor?.props).toMatchObject({
    accessible: false,
    accessibilityElementsHidden: true,
    importantForAccessibility: "no-hide-descendants",
  });
  const [named] = nodes(draw(Icon, { name: "info", label: "Info" }), "View");
  expect(named?.props).toMatchObject({
    accessible: true,
    accessibilityRole: "image",
    accessibilityLabel: "Info",
  });
});

test("text takes its role's size, weight and growth limit, and its colour from the theme", () => {
  useThemeKind("ios-glass");
  const [title] = nodes(
    draw(Text, { role: "largeTitle", children: "Chats", header: true }),
    "Text",
  );
  expect(styleOf(title!)).toMatchObject({
    fontSize: 34,
    lineHeight: 41,
    fontWeight: "700",
    color: "#000000",
  });
  expect(title?.props).toMatchObject({
    accessibilityRole: "header",
    maxFontSizeMultiplier: 2,
  });
  const [badge] = nodes(
    draw(Text, {
      role: "caption",
      strong: true,
      color: "labelSecondary",
      children: "9",
    }),
    "Text",
  );
  expect(styleOf(badge!)).toMatchObject({
    fontWeight: "600",
    color: "rgba(60,60,67,0.75)",
  });
  const [tab] = nodes(draw(Text, { role: "tab", children: "All" }), "Text");
  expect(tab?.props.maxFontSizeMultiplier).toBe(1.35);
  useThemeKind("android");
  const [body] = nodes(draw(Text, { role: "body", children: "Hi" }), "Text");
  expect(styleOf(body!)).toMatchObject({ fontSize: 16, lineHeight: 24 });
});

test("a person's name takes a colour from the avatar tints in place of a role's colour", () => {
  useThemeKind("ios-glass");
  const colour = (props: r<Record<string, unknown>>) =>
    styleOf(
      nodes(
        draw(Text, { role: "caption", children: "Mum", ...props }),
        "Text",
      )[0]!,
    ).color;
  expect(colour({ tint: "#7A3E14" })).toBe("#7A3E14");
  expect(colour({ tint: "#7A3E14", color: "tint" })).toBe("#7A3E14");
  expect(colour({ tint: undefined, color: "tint" })).toBe("#0B6F78");
});

test("glass is the native iOS 26 effect behind the content, which takes no touches or focus", () => {
  useThemeKind("ios-glass");
  const tree = draw(GlassSurface, { radius: 22, children: "x" });
  const [glass] = nodes(tree, "GlassView");
  expect(glass?.props).toMatchObject({
    glassEffectStyle: "regular",
    isInteractive: false,
    pointerEvents: "none",
    accessible: false,
    accessibilityElementsHidden: true,
  });
  expect(styleOf(glass!)).toMatchObject({
    borderTopLeftRadius: 22,
    position: "absolute",
  });
  expect(glass?.props.tintColor).toBeUndefined();
  const [outer] = nodes(tree, "View");
  expect(styleOf(outer!).backgroundColor).toBeUndefined();
  const interactive = draw(GlassSurface, { interactive: true });
  expect(nodes(interactive, "GlassView")[0]?.props.isInteractive).toBe(true);
  // The primary button's tint is the app colour at 88%.
  const tint = nodes(draw(GlassSurface, { tone: "tint" }), "GlassView")[0];
  expect(tint?.props.tintColor).toBe("rgba(11,111,120,0.88)");
});

test("with Reduce Transparency a glass surface is an opaque surface from the theme, never a glass view", () => {
  useThemeKind("ios-opaque");
  for (const [tone, fill] of [
    ["control", "#E5E5EA"],
    ["sheet", "#FAFBFC"],
    ["tint", "#0B6F78"],
  ] as const) {
    const tree = draw(GlassSurface, { tone, children: "x" });
    expect(nodes(tree, "GlassView")).toHaveLength(0);
    expect(styleOf(nodes(tree, "View")[0]!).backgroundColor).toBe(fill);
  }
});

test("on Android a glass surface is a Material tonal surface", () => {
  useThemeKind("android");
  for (const [tone, fill] of [
    ["control", "#E3E9EA"],
    ["sheet", "#EFF5F6"],
    ["tint", "#006971"],
  ] as const) {
    const tree = draw(GlassSurface, { tone });
    expect(nodes(tree, "GlassView")).toHaveLength(0);
    expect(styleOf(nodes(tree, "View")[0]!).backgroundColor).toBe(fill);
  }
});

test("no surface or button draws a shadow, border or elevation, on any platform", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    for (const tree of [
      draw(GlassSurface, { tone: "sheet", children: "x" }),
      draw(PrimaryButton, { label: "Continue", onPress: noop }),
      draw(SecondaryButton, { label: "Skip", onPress: noop }),
      draw(GlassIconButton, { label: "Search", icon: "search", onPress: noop }),
    ])
      expect(decorations(tree)).toEqual([]);
  }
});

test("a surface takes one radius for all corners, or each corner's own, and a placement", () => {
  useThemeKind("android");
  const rounded = draw(GlassSurface, {
    radius: { topLeft: 28, topRight: 28, bottomRight: 0, bottomLeft: 0 },
    layout: { position: "absolute", left: 0, right: 0, bottom: 0 },
  });
  expect(styleOf(nodes(rounded, "View")[0]!)).toMatchObject({
    borderTopLeftRadius: 28,
    borderBottomLeftRadius: 0,
    position: "absolute",
    bottom: 0,
  });
});

test("the primary button is a prominent tinted glass capsule on iOS, with its label announced", () => {
  useThemeKind("ios-glass");
  const pressed: string[] = [];
  const tree = draw(PrimaryButton, {
    label: "Continue",
    onPress: () => pressed.push("go"),
  });
  const [glass] = nodes(tree, "GlassView");
  expect(glass?.props.tintColor).toBe("rgba(11,111,120,0.88)");
  expect(glass?.props.isInteractive).toBe(true);
  const button = pressable(tree, "Continue");
  expect(button.props).toMatchObject({
    accessibilityRole: "button",
    accessibilityState: { disabled: false },
    disabled: false,
  });
  expect(styleOf(button).height).toBe(52);
  expect(styleOf(nodes(tree, "View")[0]!)).toMatchObject({
    borderTopLeftRadius: 26,
  });
  expect(touchHeight(button)).toBeGreaterThanOrEqual(44);
  expect(styleOf(nodes(tree, "Text")[0]!).color).toBe("#FFFFFF");
  expect(text(tree)).toBe("Continue");
  expect(pressedStyle(button).opacity).toBe(0.6);
  (button.props.onPress as () => void)();
  expect(pressed).toEqual(["go"]);
});

test("a disabled primary button is announced as disabled and loses its tint", () => {
  useThemeKind("ios-glass");
  const tree = draw(PrimaryButton, {
    label: "Continue",
    onPress: noop,
    disabled: true,
  });
  expect(nodes(tree, "GlassView")[0]?.props).toMatchObject({
    isInteractive: false,
  });
  expect(nodes(tree, "GlassView")[0]?.props.tintColor).toBeUndefined();
  expect(pressable(tree, "Continue").props).toMatchObject({
    disabled: true,
    accessibilityState: { disabled: true },
  });
  expect(styleOf(nodes(tree, "Text")[0]!).color).toBe("rgba(60,60,67,0.60)");
  useThemeKind("android");
  const android = draw(PrimaryButton, {
    label: "Continue",
    onPress: noop,
    disabled: true,
  });
  expect(styleOf(nodes(android, "View")[0]!).backgroundColor).toBe(
    "rgba(23,29,30,0.12)",
  );
});

test("on Android the primary button is the Material 3 filled button: 40 pt, fully rounded, with a 44 pt touch area", () => {
  useThemeKind("android");
  const tree = draw(PrimaryButton, { label: "Continue", onPress: noop });
  expect(nodes(tree, "GlassView")).toHaveLength(0);
  expect(styleOf(nodes(tree, "View")[0]!)).toMatchObject({
    backgroundColor: "#006971",
    borderTopLeftRadius: 20,
  });
  const button = pressable(tree, "Continue");
  expect(styleOf(button).height).toBe(40);
  expect(touchHeight(button)).toBeGreaterThanOrEqual(44);
  expect(button.props.android_ripple).toBeDefined();
  expect(pressedStyle(button).opacity).toBeUndefined();
  useThemeKind("ios-opaque");
  const opaque = draw(PrimaryButton, { label: "Continue", onPress: noop });
  expect(styleOf(nodes(opaque, "View")[0]!).backgroundColor).toBe("#0B6F78");
});

test("the secondary button is a quiet glass capsule (tonal on Android) or plain text, and destructive ones say so", () => {
  useThemeKind("ios-glass");
  const glass = draw(SecondaryButton, {
    label: "See all plans",
    onPress: noop,
  });
  expect(nodes(glass, "GlassView")).toHaveLength(1);
  expect(nodes(glass, "GlassView")[0]?.props.tintColor).toBeUndefined();
  expect(styleOf(nodes(glass, "Text")[0]!).color).toBe("#0B6F78");
  const plain = draw(SecondaryButton, {
    label: "Restore purchase",
    onPress: noop,
    variant: "text",
  });
  expect(nodes(plain, "GlassView")).toHaveLength(0);
  expect(touchHeight(pressable(plain, "Restore purchase"))).toBe(44);
  const destructive = draw(SecondaryButton, {
    label: "Delete",
    onPress: noop,
    variant: "text",
    destructive: true,
  });
  expect(styleOf(nodes(destructive, "Text")[0]!).color).toBe("#CC0014");
  useThemeKind("android");
  const tonal = draw(SecondaryButton, { label: "Skip", onPress: noop });
  expect(styleOf(nodes(tonal, "View")[0]!).backgroundColor).toBe("#CDE7EA");
  expect(styleOf(nodes(tonal, "Text")[0]!).color).toBe("#171D1E");
  expect(touchHeight(pressable(tonal, "Skip"))).toBeGreaterThanOrEqual(44);
});

test("an icon button is a labelled 44 pt glass circle, or 32 pt with a 44 pt touch area", () => {
  useThemeKind("ios-glass");
  const regular = draw(GlassIconButton, {
    label: "Compose",
    icon: "compose",
    onPress: noop,
  });
  const button = pressable(regular, "Compose");
  expect(button.props.accessibilityRole).toBe("button");
  expect(styleOf(button)).toMatchObject({
    width: 44,
    height: 44,
    borderRadius: 22,
  });
  expect(nodes(regular, "GlassView")).toHaveLength(1);
  expect(nodes(regular, "Lucide:SquarePen")).toHaveLength(1);
  const small = draw(GlassIconButton, {
    label: "New Space",
    icon: "add",
    size: "small",
    onPress: noop,
  });
  const plus = pressable(small, "New Space");
  expect(styleOf(plus)).toMatchObject({ width: 32, height: 32 });
  expect(plus.props.hitSlop).toEqual({ top: 6, bottom: 6, left: 6, right: 6 });
  expect(nodes(small, "Lucide:Plus")[0]?.props.size).toBe(16);
});

test("on Android an icon button is a tonal circle, or bare as a top bar's navigation icon, with a 44 pt touch area", () => {
  useThemeKind("android");
  const tonal = draw(GlassIconButton, {
    label: "Compose",
    icon: "compose",
    onPress: noop,
  });
  expect(nodes(tonal, "GlassView")).toHaveLength(0);
  expect(styleOf(nodes(tonal, "View")[0]!).backgroundColor).toBe("#CDE7EA");
  expect(touchHeight(pressable(tonal, "Compose"))).toBeGreaterThanOrEqual(44);
  const bare = draw(GlassIconButton, {
    label: "Back",
    icon: "back",
    tone: "plain",
    onPress: noop,
  });
  expect(styleOf(nodes(bare, "View")[0]!).backgroundColor).toBeUndefined();
});

test("an icon button can hold the person's avatar, and a disabled one says so", () => {
  useThemeKind("ios-glass");
  const avatar = draw(GlassIconButton, {
    label: "Settings",
    onPress: noop,
    children: createElement("View", { testID: "avatar" }),
  });
  expect(nodes(avatar, "Lucide:Ellipsis")).toHaveLength(0);
  expect(
    nodes(avatar, "View").some((node) => node.props.testID === "avatar"),
  ).toBe(true);
  const off = draw(GlassIconButton, {
    label: "Send",
    icon: "send",
    disabled: true,
    onPress: noop,
  });
  expect(pressable(off, "Send").props).toMatchObject({
    disabled: true,
    accessibilityState: { disabled: true },
  });
  expect(nodes(off, "Lucide:ArrowUp")[0]?.props.color).toBe(
    "rgba(60,60,67,0.30)",
  );
});

test("the theme the test set is the one the primitives read", () => {
  useThemeKind("ios-opaque");
  expect(env.theme.glass).toBe(false);
});

test("the search capsule is one button that opens search: a quiet 44 pt capsule on iOS, a 56 pt Material bar on Android", () => {
  const pressed: string[] = [];
  const props = {
    label: "Search messages and memories",
    onPress: () => pressed.push("search"),
  };
  useThemeKind("ios-glass");
  const ios = draw(SearchCapsule, props);
  const [frame] = nodes(ios, "View");
  expect(styleOf(frame!)).toMatchObject({
    height: 44,
    borderRadius: 22,
    backgroundColor: "rgba(120,120,128,0.12)",
  });
  const button = pressable(ios, "Search messages and memories");
  expect(button.props.accessibilityRole).toBe("button");
  expect(touchHeight(button)).toBe(44);
  (button.props.onPress as () => void)();
  expect(pressed).toEqual(["search"]);
  expect(text(ios)).toBe("Search messages and memories");
  expect(nodes(ios, "Lucide:Search")[0]?.props.size).toBe(20);
  expect(decorations(ios)).toEqual([]);

  useThemeKind("android");
  const android = draw(SearchCapsule, props);
  expect(styleOf(nodes(android, "View")[0]!)).toMatchObject({
    height: 56,
    borderRadius: 28,
    backgroundColor: "#E3E9EA",
  });
  expect(touchHeight(pressable(android, props.label))).toBe(56);
  expect(nodes(android, "Lucide:Search")[0]?.props.size).toBe(24);
});

test("the search capsule takes its place from the screen, never its look", () => {
  useThemeKind("ios-glass");
  const placed = draw(SearchCapsule, {
    label: "Search messages and memories",
    onPress: noop,
    layout: { marginHorizontal: 16, marginTop: 12, marginBottom: 16 },
  });
  expect(styleOf(nodes(placed, "View")[0]!)).toMatchObject({
    height: 44,
    marginHorizontal: 16,
    marginTop: 12,
    marginBottom: 16,
  });
});
