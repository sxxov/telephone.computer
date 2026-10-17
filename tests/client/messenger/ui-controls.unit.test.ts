import { expect, test } from "bun:test";
import { hitSlopFor } from "../../../packages/client/messenger/src/ui/components/hit";
import { pressFeedback } from "../../../packages/client/messenger/src/ui/components/press";
import {
  createElement,
  decorations,
  draw,
  env,
  load,
  modifierOf,
  modifiersOf,
  mount,
  nodes,
  symbols,
  pressable,
  pressedStyle,
  styleOf,
  text,
  touchHeight,
  themeOf,
  useThemeKind,
  type ThemeKind,
} from "./ui.support";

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

test("glass is the native iOS 26 effect with its content inside it", () => {
  useThemeKind("ios");
  const content = createElement("View", { testID: "content" });
  const tree = draw(GlassSurface, { radius: 22, children: content });
  const [glass] = nodes(tree, "GlassView");
  expect(glass?.props).toMatchObject({
    glassEffectStyle: "regular",
    isInteractive: false,
  });
  expect(styleOf(glass!)).toMatchObject({
    borderTopLeftRadius: 22,
    overflow: "hidden",
  });
  // The content is the glass's own child, not a sibling over a layer that cannot take a touch.
  expect(nodes(glass?.props.children, "View")[0]?.props.testID).toBe("content");
  expect(glass?.props.pointerEvents).toBeUndefined();
  expect(glass?.props.accessibilityElementsHidden).toBeUndefined();
  expect(glass?.props.tintColor).toBeUndefined();
  expect(styleOf(glass!).backgroundColor).toBeUndefined();
  const interactive = draw(GlassSurface, { interactive: true });
  expect(nodes(interactive, "GlassView")[0]?.props.isInteractive).toBe(true);
  // The primary tint is the app colour at 88%, a token because a system
  // colour cannot be mixed with alpha.
  const tint = nodes(draw(GlassSurface, { tone: "tint" }), "GlassView")[0];
  expect(tint?.props.tintColor).toBe(env.theme.tokens.primaryGlass);
  expect<unknown>(env.theme.tokens.primaryGlass).toEqual({
    dynamic: { light: "rgba(11,111,120,0.88)", dark: "rgba(79,209,220,0.88)" },
  });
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
      expect(styleOf(nodes(tree, "GlassView")[0]!).backgroundColor).toBe(
        undefined,
      );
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
  useThemeKind("ios");
  const glass = draw(GlassSurface, {
    radius: 20,
    layout: { position: "absolute", left: 0, right: 0, bottom: 0 },
  });
  expect(styleOf(nodes(glass, "GlassView")[0]!)).toMatchObject({
    borderTopLeftRadius: 20,
    position: "absolute",
    bottom: 0,
  });
});

test("the primary button is the system prominent glass button on iOS, in the tint, with its label announced", () => {
  useThemeKind("ios");
  const pressed: string[] = [];
  const tree = draw(PrimaryButton, {
    label: "Continue",
    onPress: () => pressed.push("go"),
  });
  // The host seeds its tint from the app's colour and sizes itself to the button, whose height is the system's.
  expect(nodes(tree, "SwiftHost")[0]?.props).toMatchObject({
    colorScheme: "light",
    seedColor: env.theme.seed,
    matchContents: { vertical: true },
  });
  const [button] = nodes(tree, "SwiftButton");
  expect(modifiersOf(button!)).toEqual([
    { $type: "buttonStyle", style: "glassProminent" },
    { $type: "controlSize", size: "large" },
    { $type: "tint", tint: env.theme.tokens.primary },
    { $type: "disabled", disabled: false },
    { $type: "accessibilityLabel", label: "Continue" },
  ]);
  const [label] = nodes(tree, "SwiftText");
  expect(modifierOf(label!, "font")).toMatchObject({ textStyle: "headline" });
  expect(modifierOf(label!, "foregroundStyle").style).toBe(
    env.theme.tokens.primaryForeground,
  );
  // The label fills the button's width, so the capsule spans its layout.
  expect(modifierOf(label!, "frame")).toMatchObject({ maxWidth: Infinity });
  expect(text(tree)).toBe("Continue");
  // The glass is the system button's own, which answers touch; no layer is drawn here.
  expect(nodes(tree, "GlassView")).toHaveLength(0);
  (button?.props.onPress as () => void)();
  expect(pressed).toEqual(["go"]);
  // A screen reader finds it as a button with its label.
  expect(pressable(tree, "Continue").props).toMatchObject({
    accessibilityRole: "button",
    disabled: false,
  });
});

test("the primary button's label reads on the tint in dark mode, and a disabled one is dimmed by the system", () => {
  useThemeKind("ios-dark");
  const dark = draw(PrimaryButton, { label: "Continue", onPress: noop });
  expect(
    modifierOf(nodes(dark, "SwiftText")[0]!, "foregroundStyle").style,
  ).toEqual({ dynamic: { light: "#FFFFFF", dark: "#00363B" } });
  const off = draw(PrimaryButton, {
    label: "Continue",
    onPress: noop,
    disabled: true,
  });
  expect(modifierOf(nodes(off, "SwiftButton")[0]!, "disabled")).toMatchObject({
    disabled: true,
  });
  expect(modifierOf(nodes(off, "SwiftText")[0]!, "foregroundStyle").style).toBe(
    env.theme.tokens.disabledForeground,
  );
  expect(pressable(off, "Continue").props).toMatchObject({
    disabled: true,
    accessibilityState: { disabled: true },
  });
});

test("on Android the primary button is the Material 3 filled button: 40 dp in a 48 dp touch area, in the tokens", () => {
  useThemeKind("android");
  const pressed: string[] = [];
  const tree = draw(PrimaryButton, {
    label: "Continue",
    onPress: () => pressed.push("go"),
    layout: { flex: 1 },
  });
  expect(nodes(tree, "SwiftButton")).toHaveLength(0);
  const [host] = nodes(tree, "ComposeHost");
  expect(host?.props).toMatchObject({ colorScheme: "light" });
  // The host is at least the 48 dp touch area and grows with the text, placed by the screen; the 40 dp button is in its middle.
  expect(host?.props.style).toEqual([
    { flex: 1 },
    undefined,
    { minHeight: 48 },
  ]);
  expect(host?.props.matchContents).toEqual({ vertical: true });
  const [box] = nodes(tree, "Box");
  expect(box?.props.contentAlignment).toBe("center");
  expect(modifiersOf(box!)[0]).toEqual({
    $type: "defaultMinSize",
    minHeight: 48,
  });
  const [button] = nodes(tree, "ComposeButton");
  expect(button?.props.enabled).toBe(true);
  expect(button?.props.colors).toEqual({
    containerColor: "#006971",
    contentColor: "#FFFFFF",
    disabledContainerColor: "rgba(23,29,30,0.12)",
    disabledContentColor: "rgba(23,29,30,0.38)",
  });
  // No height is fixed around the text: the button is Material's 40 dp and grows with it.
  expect(modifiersOf(button!)).toEqual([
    { $type: "fillMaxWidth", fraction: undefined },
  ]);
  (button?.props.onClick as () => void)();
  expect(pressed).toEqual(["go"]);
  // Material's button grows its touch target to 48 dp itself, so the host adds no tap node of its own.
  expect(modifiersOf(box!)).toHaveLength(1);
  expect(text(tree)).toBe("Continue");
  useThemeKind("android-dark");
  const dark = draw(PrimaryButton, { label: "Continue", onPress: noop });
  expect(nodes(dark, "ComposeButton")[0]?.props.colors).toMatchObject({
    containerColor: "#4FD8E3",
    contentColor: "#00363B",
  });
});

test("a disabled Android primary button is disabled", () => {
  useThemeKind("android");
  const tree = draw(PrimaryButton, {
    label: "Continue",
    onPress: noop,
    disabled: true,
  });
  expect(nodes(tree, "ComposeButton")[0]?.props.enabled).toBe(false);
  expect(pressable(tree, "Continue").props.disabled).toBe(true);
});

test("the secondary button is the system glass button on iOS, or a borderless text button, and destructive ones say so", () => {
  useThemeKind("ios");
  const glass = draw(SecondaryButton, {
    label: "See all plans",
    onPress: noop,
  });
  const [button] = nodes(glass, "SwiftButton");
  expect(modifierOf(button!, "buttonStyle").style).toBe("glass");
  expect(button?.props.role).toBeUndefined();
  // The glass button spans its layout, its label in the tint.
  expect(nodes(glass, "SwiftHost")[0]?.props).toMatchObject({
    matchContents: { vertical: true },
    style: [undefined, undefined],
  });
  expect(
    modifierOf(nodes(glass, "SwiftText")[0]!, "foregroundStyle").style,
  ).toBe(env.theme.tokens.primary);
  const plain = draw(SecondaryButton, {
    label: "Restore purchase",
    onPress: noop,
    variant: "text",
  });
  const [bare] = nodes(plain, "SwiftButton");
  expect(modifierOf(bare!, "buttonStyle").style).toBe("borderless");
  // A text button takes its label's width, is centred in its parent, and its label frame is its 44 pt touch area.
  expect(nodes(plain, "SwiftHost")[0]?.props).toMatchObject({
    matchContents: true,
    style: [{ alignSelf: "center" }, undefined],
  });
  expect(modifierOf(nodes(plain, "SwiftText")[0]!, "frame")).toMatchObject({
    minHeight: 44,
  });
  const destructive = draw(SecondaryButton, {
    label: "Delete",
    onPress: noop,
    variant: "text",
    destructive: true,
  });
  expect(nodes(destructive, "SwiftButton")[0]?.props.role).toBe("destructive");
  expect(
    modifierOf(nodes(destructive, "SwiftText")[0]!, "foregroundStyle").style,
  ).toBe(env.theme.tokens.destructive);
  const placed = draw(SecondaryButton, {
    label: "Try again",
    onPress: noop,
    variant: "text",
    layout: { alignSelf: "flex-start" },
  });
  expect(nodes(placed, "SwiftHost")[0]?.props.style).toEqual([
    { alignSelf: "flex-start" },
    undefined,
  ]);
});

test("on Android the secondary button is a tonal button or a text button, in a host at least 48 dp tall", () => {
  useThemeKind("android");
  const tonal = draw(SecondaryButton, { label: "Skip", onPress: noop });
  const [button] = nodes(tonal, "FilledTonalButton");
  expect(button?.props.colors).toMatchObject({
    containerColor: "#CDE7EA",
    contentColor: "#171D1E",
  });
  // The tonal button spans its layout; only a text button is centred by default.
  expect(nodes(tonal, "ComposeHost")[0]?.props.style).toEqual([
    undefined,
    undefined,
    { minHeight: 48 },
  ]);
  const text = draw(SecondaryButton, {
    label: "Later",
    onPress: noop,
    variant: "text",
    destructive: true,
  });
  const [quiet] = nodes(text, "TextButton");
  expect(quiet?.props.colors).toMatchObject({ contentColor: "#BA1A1A" });
  expect(nodes(text, "ComposeHost")[0]?.props.matchContents).toEqual({
    horizontal: true,
    vertical: true,
  });
  expect(pressable(text, "Later").props.disabled).toBe(false);
});

test("an icon button is the system glass circle on iOS: regular, or small in a 44 pt touch area that keeps the row's room", () => {
  useThemeKind("ios");
  const pressed: string[] = [];
  const regular = draw(GlassIconButton, {
    label: "Compose",
    icon: "compose",
    onPress: () => pressed.push("compose"),
  });
  const [button] = nodes(regular, "SwiftButton");
  expect(modifiersOf(button!)).toEqual([
    { $type: "buttonStyle", style: "glass" },
    { $type: "buttonBorderShape", shape: "circle" },
    { $type: "controlSize", size: "regular" },
    { $type: "disabled", disabled: false },
    { $type: "accessibilityLabel", label: "Compose" },
  ]);
  // The glyph is the table's SF Symbol, semibold like the labels beside it.
  const [glyph] = nodes(regular, "SwiftImage");
  expect(glyph?.props.systemName).toBe("square.and.pencil");
  expect(modifierOf(glyph!, "font")).toEqual({
    $type: "font",
    size: 22,
    weight: "semibold",
  });
  expect(modifierOf(glyph!, "foregroundStyle").style).toBe(
    env.theme.tokens.foreground,
  );
  (button?.props.onPress as () => void)();
  expect(pressed).toEqual(["compose"]);
  // The regular circle is the touch minimum already, so it takes the room of its host.
  expect(nodes(regular, "SwiftHost")[0]?.props.style).toEqual([{}, undefined]);

  const small = draw(GlassIconButton, {
    label: "New Space",
    icon: "add",
    size: "small",
    onPress: () => pressed.push("new"),
  });
  const [plus] = nodes(small, "SwiftButton");
  expect(modifierOf(plus!, "controlSize").size).toBe("small");
  expect(modifierOf(nodes(small, "SwiftImage")[0]!, "font")).toMatchObject({
    size: 16,
  });
  // The 32 pt circle sits in a 44 pt frame that is tappable all over, and the host gives the 6 pt back.
  expect(modifierOf(plus!, "frame")).toEqual({
    $type: "frame",
    minWidth: 44,
    minHeight: 44,
  });
  expect(modifierOf(plus!, "contentShape")).toMatchObject({
    shape: "rectangle",
  });
  (modifierOf(plus!, "onTapGesture").eventListener as () => void)();
  expect(pressed).toEqual(["compose", "new"]);
  expect(nodes(small, "SwiftHost")[0]?.props.style).toEqual([
    { margin: -6 },
    undefined,
  ]);
});

test("a disabled icon button takes no tap on its margin and dims its glyph", () => {
  useThemeKind("ios");
  const off = draw(GlassIconButton, {
    label: "Send",
    icon: "send",
    size: "small",
    disabled: true,
    onPress: noop,
  });
  const [button] = nodes(off, "SwiftButton");
  expect(modifierOf(button!, "disabled")).toMatchObject({ disabled: true });
  expect(
    modifiersOf(button!).some(
      (candidate) => candidate.$type === "onTapGesture",
    ),
  ).toBe(false);
  expect(
    modifierOf(nodes(off, "SwiftImage")[0]!, "foregroundStyle").style,
  ).toBe(env.theme.tokens.subtle);
  expect(pressable(off, "Send").props.disabled).toBe(true);
});

test("on Android an icon button is a tonal circle, or bare as a top bar's navigation icon, in a 48 dp touch area", () => {
  useThemeKind("android");
  const tonal = draw(GlassIconButton, {
    label: "Compose",
    icon: "compose",
    onPress: noop,
  });
  expect(nodes(tonal, "FilledTonalIconButton")).toHaveLength(1);
  const [button] = nodes(tonal, "FilledTonalIconButton");
  expect(button?.props.colors).toMatchObject({ containerColor: "#CDE7EA" });
  // Material's own 40 dp container, which grows its touch target to 48 dp (a size here would stop it), in a 48 dp host that hands the 4 dp back to the row.
  expect(modifiersOf(button!).map((modifier) => modifier.$type)).toEqual([
    "semantics",
  ]);
  expect(modifierOf(button!, "semantics").contentDescription).toBe("Compose");
  expect(nodes(tonal, "ComposeHost")[0]?.props.style).toEqual([
    { margin: -4 },
    { width: 48, height: 48 },
  ]);
  expect(
    modifiersOf(nodes(tonal, "Box")[0]!).map((modifier) => modifier.$type),
  ).toEqual(["fillMaxSize"]);
  expect(pressable(tonal, "Compose").props.disabled).toBe(false);
  const bare = draw(GlassIconButton, {
    label: "Back",
    icon: "back",
    tone: "plain",
    onPress: noop,
  });
  expect(nodes(bare, "IconButton")).toHaveLength(1);
  expect(nodes(bare, "FilledTonalIconButton")).toHaveLength(0);
  const small = draw(GlassIconButton, {
    label: "Add",
    icon: "add",
    size: "small",
    onPress: noop,
  });
  expect(modifiersOf(nodes(small, "FilledTonalIconButton")[0]!)).toContainEqual(
    { $type: "size", width: 28, height: 28 },
  );
  // The 28 dp circle is under 48 dp and cannot grow, so the margin takes the tap, as one node with the label.
  const pressed: string[] = [];
  const tapped = draw(GlassIconButton, {
    label: "Add",
    icon: "add",
    size: "small",
    onPress: () => pressed.push("add"),
  });
  const margin = modifiersOf(nodes(tapped, "Box")[0]!);
  expect(margin.map((modifier) => modifier.$type)).toEqual([
    "fillMaxSize",
    "semantics",
    "clickable",
  ]);
  expect(margin[1]?.contentDescription).toBe("Add");
  (margin[2]?.eventListener as () => void)();
  expect(pressed).toEqual(["add"]);
  const off = draw(GlassIconButton, {
    label: "Add",
    icon: "add",
    size: "small",
    disabled: true,
    onPress: noop,
  });
  expect(modifiersOf(nodes(off, "Box")[0]!)).toHaveLength(1);
});

test("an icon button draws its Material Symbol as an image, once it is drawn", async () => {
  useThemeKind("android");
  env.system.os = "android";
  env.native.drawn.length = 0;
  try {
    const shown = mount(GlassIconButton, {
      label: "Compose",
      icon: "compose",
      onPress: noop,
    });
    // The first render has no image yet: the button draws without its glyph for that moment.
    expect(nodes(shown.tree, "ComposeIcon")).toHaveLength(0);
    shown.flush();
    await new Promise<void>((done) => setTimeout(done, 0));
    shown.flush();
    expect(env.native.drawn).toEqual([
      {
        symbol: "edit_square",
        size: 22,
        color: String(env.theme.colors.label),
      },
    ]);
    const [icon] = nodes(shown.tree, "ComposeIcon");
    expect(icon?.props).toMatchObject({
      size: 22,
      source: { uri: `edit_square:22:${String(env.theme.colors.label)}` },
    });
    shown.unmount();
  } finally {
    env.system.os = "ios";
  }
});

test("a Material Symbol that fails to draw is reported, and the button stays without its glyph", async () => {
  useThemeKind("android");
  env.system.os = "android";
  env.native.reported.length = 0;
  const failure = new Error("render_failed");
  const draws = env.native.draw;
  env.native.draw = () => Promise.reject(failure);
  try {
    const shown = mount(GlassIconButton, {
      label: "Reply",
      icon: "reply",
      onPress: noop,
    });
    shown.flush();
    await new Promise<void>((done) => setTimeout(done, 0));
    shown.flush();
    // Sentry has it, and nothing is left unhandled.
    expect(env.native.reported).toEqual([failure]);
    expect(nodes(shown.tree, "ComposeIcon")).toHaveLength(0);
    expect(nodes(shown.tree, "FilledTonalIconButton")).toHaveLength(1);
    shown.unmount();
  } finally {
    env.native.draw = draws;
    env.system.os = "ios";
  }
});

test("an icon button can hold the person's avatar, drawn here because a native label holds no React Native view", () => {
  useThemeKind("ios");
  const avatar = draw(GlassIconButton, {
    label: "Settings",
    onPress: noop,
    children: createElement("View", { testID: "avatar" }),
  });
  expect(nodes(avatar, "SwiftButton")).toHaveLength(0);
  expect(symbols(avatar, "more")).toHaveLength(0);
  expect(
    nodes(avatar, "View").some((node) => node.props.testID === "avatar"),
  ).toBe(true);
  // The glass holds the pressable: its content is inside the glass.
  const [glass] = nodes(avatar, "GlassView");
  expect(glass?.props.isInteractive).toBe(true);
  expect(
    nodes(glass?.props.children, "Pressable")[0]?.props.accessibilityLabel,
  ).toBe("Settings");
  const button = nodes(avatar, "Pressable")[0]!;
  expect(styleOf(button)).toMatchObject({ width: 44, height: 44 });
  expect(button.props.hitSlop).toEqual({
    top: 0,
    bottom: 0,
    left: 0,
    right: 0,
  });
  useThemeKind("android");
  const tonal = draw(GlassIconButton, {
    label: "Settings",
    onPress: noop,
    children: createElement("View", { testID: "avatar" }),
  });
  expect(nodes(tonal, "GlassView")).toHaveLength(0);
  expect(styleOf(nodes(tonal, "View")[0]!).backgroundColor).toBe("#CDE7EA");
  expect(touchHeight(pressable(tonal, "Settings"))).toBeGreaterThanOrEqual(48);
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
  expect(symbols(ios, "search")[0]?.props.size).toBe(20);
  expect(decorations(ios)).toEqual([]);

  useThemeKind("android");
  const android = draw(SearchCapsule, props);
  expect(styleOf(nodes(android, "View")[0]!)).toMatchObject({
    height: 56,
    borderRadius: 28,
    backgroundColor: "#E3E9EA",
  });
  expect(touchHeight(pressable(android, props.label))).toBe(56);
  expect(symbols(android, "search")[0]?.props.size).toBe(24);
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
