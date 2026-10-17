import { expect, test } from "bun:test";
import { hitSlopFor } from "../../../packages/client/messenger/src/ui/components/hit";
import { pressFeedback } from "../../../packages/client/messenger/src/ui/components/press";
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
  themeOf,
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

const KINDS: ThemeKind[] = ["ios", "ios-dark", "android", "android-dark"];
const noop = () => undefined;

test("an icon is a Lucide glyph picked by meaning, in the theme's colour at the design's stroke", () => {
  useThemeKind("ios");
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
    color: env.theme.colors.label,
  });
  expect<unknown>(env.theme.colors.label).toEqual({ semantic: ["label"] });
  useThemeKind("android");
  const [android] = nodes(
    draw(Icon, { name: "search", color: "tint" }),
    "Lucide:Search",
  );
  expect(android?.props.color).toBe("#006971");
  useThemeKind("android-dark");
  const [dark] = nodes(
    draw(Icon, { name: "search", color: "tint" }),
    "Lucide:Search",
  );
  expect(dark?.props.color).toBe("#4FD8E3");
});

test("an icon is hidden from screen readers unless it is given a label", () => {
  useThemeKind("ios");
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
  useThemeKind("ios");
  const [title] = nodes(
    draw(Text, { role: "largeTitle", children: "Chats", header: true }),
    "Text",
  );
  expect(styleOf(title!)).toMatchObject({
    fontSize: 34,
    lineHeight: 41,
    fontWeight: "700",
    color: env.theme.colors.label,
  });
  expect(title?.props).toMatchObject({
    accessibilityRole: "header",
    maxFontSizeMultiplier: 2,
    // iOS text follows the Dynamic Type style of its role.
    dynamicTypeRamp: "largeTitle",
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
    color: env.theme.colors.labelSecondary,
  });
  expect(
    nodes(draw(Text, { role: "callout", children: "x" }), "Text")[0]?.props
      .dynamicTypeRamp,
  ).toBe("subheadline");
  const [tab] = nodes(draw(Text, { role: "tab", children: "All" }), "Text");
  expect(tab?.props.maxFontSizeMultiplier).toBe(1.35);
  useThemeKind("android");
  const [body] = nodes(draw(Text, { role: "body", children: "Hi" }), "Text");
  expect(styleOf(body!)).toMatchObject({ fontSize: 16, lineHeight: 24 });
  // Android keeps the Material sizes, which React Native scales by the system font size.
  expect(body?.props.dynamicTypeRamp).toBeUndefined();
});

test("text names a design-system token as well as a colour role, and follows the appearance", () => {
  const colour = (color: string) =>
    styleOf(
      nodes(draw(Text, { role: "body", color, children: "x" }), "Text")[0]!,
    ).color;
  useThemeKind("android");
  expect(colour("mutedForeground")).toBe("#3F484A");
  expect(colour("labelSecondary")).toBe("#3F484A");
  expect(colour("destructive")).toBe("#BA1A1A");
  useThemeKind("android-dark");
  expect(colour("mutedForeground")).toBe("#BFC8CA");
  expect(colour("labelSecondary")).toBe("#BFC8CA");
  useThemeKind("ios-dark");
  expect(colour("mutedForeground")).toBe(env.theme.tokens.mutedForeground);
  expect(colour("mutedForeground")).toEqual({
    dynamic: {
      light: "rgba(60,60,67,0.78)",
      dark: "rgba(235,235,245,0.60)",
      highContrastLight: "rgba(60,60,67,0.92)",
      highContrastDark: "rgba(235,235,245,0.85)",
    },
  });
});

test("a person's name takes a colour from the avatar tints in place of a role's colour", () => {
  useThemeKind("ios");
  const colour = (props: r<Record<string, unknown>>) =>
    styleOf(
      nodes(
        draw(Text, { role: "caption", children: "Mum", ...props }),
        "Text",
      )[0]!,
    ).color;
  expect(colour({ tint: "#7A3E14" })).toBe("#7A3E14");
  expect(colour({ tint: "#7A3E14", color: "tint" })).toBe("#7A3E14");
  expect(colour({ tint: undefined, color: "tint" })).toBe(
    env.theme.colors.tint,
  );
  // A tint can be a system or dynamic colour, not only a hex string.
  expect(colour({ tint: env.theme.avatarTints[0]?.text })).toBe(
    env.theme.avatarTints[0]?.text,
  );
});

test("glass is the native iOS 26 effect behind the content, which takes no touches or focus", () => {
  useThemeKind("ios");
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
  // The primary button's tint is the app colour at 88%, a token because a
  // system colour cannot be mixed with alpha; the faint one is 14%.
  const tint = nodes(draw(GlassSurface, { tone: "tint" }), "GlassView")[0];
  expect(tint?.props.tintColor).toBe(env.theme.tokens.primaryGlass);
  expect<unknown>(env.theme.tokens.primaryGlass).toEqual({
    dynamic: { light: "rgba(11,111,120,0.88)", dark: "rgba(79,209,220,0.88)" },
  });
  const soft = nodes(draw(GlassSurface, { tone: "softTint" }), "GlassView")[0];
  expect(soft?.props.tintColor).toBe(env.theme.tokens.primaryGlassSoft);
  const dim = nodes(draw(GlassSurface, { tone: "backdrop" }), "GlassView")[0];
  expect(dim?.props.tintColor).toBe(env.theme.tokens.scrim);
});

test("iOS draws glass in light and in dark, and leaves Reduce Transparency to the system", () => {
  for (const kind of ["ios", "ios-dark"] as const) {
    useThemeKind(kind);
    for (const tone of ["control", "sheet", "tint"] as const) {
      const tree = draw(GlassSurface, { tone, children: "x" });
      expect(nodes(tree, "GlassView")).toHaveLength(1);
      // No opaque stand-in is drawn behind it.
      expect(styleOf(nodes(tree, "View")[0]!).backgroundColor).toBeUndefined();
    }
  }
});

test("on Android a glass surface is a Material tonal surface, in light and in dark", () => {
  for (const [kind, fills] of [
    ["android", ["#E3E9EA", "#EFF5F6", "#006971"]],
    ["android-dark", ["#252B2C", "#171D1E", "#4FD8E3"]],
  ] as const) {
    useThemeKind(kind);
    for (const [index, tone] of (
      ["control", "sheet", "tint"] as const
    ).entries()) {
      const tree = draw(GlassSurface, { tone });
      expect(nodes(tree, "GlassView")).toHaveLength(0);
      expect(styleOf(nodes(tree, "View")[0]!).backgroundColor).toBe(
        fills[index],
      );
    }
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
  useThemeKind("ios");
  const pressed: string[] = [];
  const tree = draw(PrimaryButton, {
    label: "Continue",
    onPress: () => pressed.push("go"),
  });
  const [glass] = nodes(tree, "GlassView");
  expect(glass?.props.tintColor).toBe(env.theme.tokens.primaryGlass);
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
  expect(styleOf(nodes(tree, "Text")[0]!).color).toBe(env.theme.colors.onTint);
  expect(text(tree)).toBe("Continue");
  expect(pressedStyle(button).opacity).toBe(0.6);
  (button.props.onPress as () => void)();
  expect(pressed).toEqual(["go"]);
});

test("a disabled primary button is announced as disabled and loses its tint", () => {
  useThemeKind("ios");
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
  expect(styleOf(nodes(tree, "Text")[0]!).color).toBe(
    env.theme.colors.disabledLabel,
  );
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

test("on Android the primary button is the Material 3 filled button: 40 dp, fully rounded, with a 48 dp touch area", () => {
  useThemeKind("android");
  const tree = draw(PrimaryButton, { label: "Continue", onPress: noop });
  expect(nodes(tree, "GlassView")).toHaveLength(0);
  expect(styleOf(nodes(tree, "View")[0]!)).toMatchObject({
    backgroundColor: "#006971",
    borderTopLeftRadius: 20,
  });
  const button = pressable(tree, "Continue");
  expect(styleOf(button).height).toBe(40);
  expect(touchHeight(button)).toBeGreaterThanOrEqual(48);
  // The ripple is the on-primary colour at Material's pressed state layer.
  expect(button.props.android_ripple).toEqual({
    color: env.theme.tokens.pressedOnPrimary,
  });
  expect(pressedStyle(button).opacity).toBeUndefined();
  useThemeKind("android-dark");
  const dark = draw(PrimaryButton, { label: "Continue", onPress: noop });
  expect(styleOf(nodes(dark, "View")[0]!).backgroundColor).toBe("#4FD8E3");
  expect(styleOf(nodes(dark, "Text")[0]!).color).toBe("#00363B");
});

test("the secondary button is a quiet glass capsule (tonal on Android) or plain text, and destructive ones say so", () => {
  useThemeKind("ios");
  const glass = draw(SecondaryButton, {
    label: "See all plans",
    onPress: noop,
  });
  expect(nodes(glass, "GlassView")).toHaveLength(1);
  expect(nodes(glass, "GlassView")[0]?.props.tintColor).toBeUndefined();
  expect(styleOf(nodes(glass, "Text")[0]!).color).toBe(env.theme.colors.tint);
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
  expect(styleOf(nodes(destructive, "Text")[0]!).color).toBe(
    env.theme.colors.destructive,
  );
  // A plain text button has no fill, so dimming it dims only its label.
  expect(
    styleOf(pressable(destructive, "Delete")).backgroundColor,
  ).toBeUndefined();
  expect(pressedStyle(pressable(destructive, "Delete"))).toMatchObject({
    opacity: 0.6,
  });
  useThemeKind("android");
  const tonal = draw(SecondaryButton, { label: "Skip", onPress: noop });
  expect(styleOf(nodes(tonal, "View")[0]!).backgroundColor).toBe("#CDE7EA");
  expect(styleOf(nodes(tonal, "Text")[0]!).color).toBe("#171D1E");
  expect(touchHeight(pressable(tonal, "Skip"))).toBeGreaterThanOrEqual(48);
  const plainAndroid = draw(SecondaryButton, {
    label: "Later",
    onPress: noop,
    variant: "text",
  });
  expect(touchHeight(pressable(plainAndroid, "Later"))).toBe(48);
});

test("an icon button is a labelled 44 pt glass circle, or 32 pt with a 44 pt touch area", () => {
  useThemeKind("ios");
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

test("on Android an icon button is a tonal circle, or bare as a top bar's navigation icon, with a 48 dp touch area", () => {
  useThemeKind("android");
  const tonal = draw(GlassIconButton, {
    label: "Compose",
    icon: "compose",
    onPress: noop,
  });
  expect(nodes(tonal, "GlassView")).toHaveLength(0);
  expect(styleOf(nodes(tonal, "View")[0]!).backgroundColor).toBe("#CDE7EA");
  expect(touchHeight(pressable(tonal, "Compose"))).toBeGreaterThanOrEqual(48);
  const bare = draw(GlassIconButton, {
    label: "Back",
    icon: "back",
    tone: "plain",
    onPress: noop,
  });
  expect(styleOf(nodes(bare, "View")[0]!).backgroundColor).toBeUndefined();
});

test("an icon button can hold the person's avatar, and a disabled one says so", () => {
  useThemeKind("ios");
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
    env.theme.colors.labelTertiary,
  );
});

test("the touch area reaches 44 pt on iOS and 48 dp on Android, from the theme", () => {
  useThemeKind("ios");
  expect(hitSlopFor(env.theme, { height: 32 })).toEqual({
    top: 6,
    bottom: 6,
    left: 0,
    right: 0,
  });
  expect(hitSlopFor(env.theme, { width: 20, height: 44 })).toEqual({
    top: 0,
    bottom: 0,
    left: 12,
    right: 12,
  });
  expect(hitSlopFor(env.theme, { height: 60 })).toEqual({
    top: 0,
    bottom: 0,
    left: 0,
    right: 0,
  });
  useThemeKind("android");
  expect(hitSlopFor(env.theme, { height: 32 })).toEqual({
    top: 8,
    bottom: 8,
    left: 0,
    right: 0,
  });
  expect(hitSlopFor(env.theme, { width: 20, height: 28 })).toEqual({
    top: 10,
    bottom: 10,
    left: 14,
    right: 14,
  });
});

test("press feedback: iOS highlights a pressed row and dims anything else, Android ripples in the pressed state layer", () => {
  const box = { height: 44 };
  useThemeKind("ios");
  const row = pressFeedback(env.theme, box, { row: true });
  expect(row.style({ pressed: false })).toEqual([box]);
  expect(row.style({ pressed: true })).toEqual([
    box,
    { backgroundColor: env.theme.tokens.pressed },
  ]);
  expect(row.android_ripple).toBeUndefined();
  const control = pressFeedback(env.theme, box);
  expect(control.style({ pressed: true })).toEqual([box, { opacity: 0.6 }]);
  useThemeKind("ios-dark");
  expect(
    pressFeedback(env.theme, box, { row: true }).style({ pressed: true }),
  ).toEqual([box, { backgroundColor: env.theme.tokens.pressed }]);
  // The highlight is a system colour, so it adapts to dark by itself.
  expect<unknown>(env.theme.tokens.pressed).toEqual({
    semantic: ["systemGray5"],
  });
  for (const kind of ["android", "android-dark"] as const) {
    useThemeKind(kind);
    const ripple = pressFeedback(env.theme, box, { row: true });
    // No dimming and no highlight: the ripple is the feedback.
    expect(ripple.style({ pressed: true })).toEqual([box]);
    expect(ripple.android_ripple).toEqual({ color: env.theme.tokens.pressed });
    expect(
      pressFeedback(env.theme, box, {
        ripple: env.theme.tokens.pressedOnPrimary,
        borderless: true,
      }).android_ripple,
    ).toEqual({ color: env.theme.tokens.pressedOnPrimary, borderless: true });
  }
  // Material's pressed state layer is 10% of the foreground colour.
  expect(themeOf("android").tokens.pressed).toBe("rgba(23,29,30,0.10)");
  expect(themeOf("android-dark").tokens.pressed).toBe("rgba(222,227,229,0.10)");
});

test("the search capsule is one button that opens search: a quiet 44 pt capsule on iOS, a 56 pt Material bar on Android", () => {
  const pressed: string[] = [];
  const props = {
    label: "Search messages and memories",
    onPress: () => pressed.push("search"),
  };
  useThemeKind("ios");
  const ios = draw(SearchCapsule, props);
  const [frame] = nodes(ios, "View");
  expect(styleOf(frame!)).toMatchObject({
    height: 44,
    borderRadius: 22,
    backgroundColor: env.theme.colors.fill,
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
  useThemeKind("ios");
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
