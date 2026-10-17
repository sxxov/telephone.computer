import { expect, test } from "bun:test";
import {
  createElement,
  decorations,
  draw,
  env,
  everyNode,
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

// The primitives the first run added or extended (UI-08).

const Text = await load("components/Text.tsx", "Text");
const GlassSurface = await load("components/GlassSurface.tsx", "GlassSurface");
const PillButton = await load("components/PillButton.tsx", "PillButton");
const IconTile = await load("components/IconTile.tsx", "IconTile");
const NetworkTile = await load("components/NetworkTile.tsx", "NetworkTile");
const FieldRow = await load("components/FieldRow.tsx", "FieldRow");
const PageDots = await load("components/PageDots.tsx", "PageDots");
const ProgressBar = await load("components/ProgressBar.tsx", "ProgressBar");
const ProgressRing = await load("components/ProgressRing.tsx", "ProgressRing");
const AppleSignInButton = await load(
  "components/AppleSignInButton.tsx",
  "AppleSignInButton",
);
const GoogleSignInButton = await load(
  "components/GoogleSignInButton.tsx",
  "GoogleSignInButton",
);
const BottomDock = await load("components/BottomDock.tsx", "BottomDock");
const ScreenHeader = await load("shell/ScreenHeader.tsx", "ScreenHeader");
const FirstRunPage = await load("shell/FirstRunPage.tsx", "FirstRunPage");

const KINDS: ThemeKind[] = ["ios", "ios-dark", "android", "android-dark"];
const noop = () => undefined;

test("text can ask for a fixed-width face, which is Menlo on iOS and monospace on Android", () => {
  useThemeKind("ios-glass");
  const [code] = nodes(
    draw(Text, { role: "largeTitle", mono: true, children: "K" }),
    "Text",
  );
  expect(styleOf(code!)).toMatchObject({ fontFamily: "Menlo", fontSize: 34 });
  const [plain] = nodes(draw(Text, { role: "body", children: "K" }), "Text");
  expect(styleOf(plain!).fontFamily).toBeUndefined();
  useThemeKind("android");
  const [android] = nodes(
    draw(Text, { role: "body", mono: true, children: "K" }),
    "Text",
  );
  expect(styleOf(android!).fontFamily).toBe("monospace");
});

test("a softly tinted surface is glass tinted at 14% on iOS and the tint container on Android", () => {
  useThemeKind("ios");
  const [glass] = nodes(draw(GlassSurface, { tone: "softTint" }), "GlassView");
  expect(glass?.props.tintColor).toBe(env.theme.tokens.primaryGlassSoft);
  expect<unknown>(env.theme.tokens.primaryGlassSoft).toEqual({
    dynamic: { light: "rgba(11,111,120,0.14)", dark: "rgba(79,209,220,0.14)" },
  });
  useThemeKind("android");
  expect(
    styleOf(nodes(draw(GlassSurface, { tone: "softTint" }), "View")[0]!)
      .backgroundColor,
  ).toBe("#9EF0F8");
  useThemeKind("android-dark");
  expect(
    styleOf(nodes(draw(GlassSurface, { tone: "softTint" }), "View")[0]!)
      .backgroundColor,
  ).toBe("#004F56");
});

test("the Link pill is a 32 pt tinted capsule with a 44 pt touch area, an icon and a 15 pt label, named for what it links", () => {
  useThemeKind("ios-glass");
  const pressed: string[] = [];
  const tree = draw(PillButton, {
    label: "Link",
    icon: "add",
    accessibilityLabel: "Link WhatsApp",
    onPress: () => pressed.push("link"),
  });
  const button = pressable(tree, "Link WhatsApp");
  expect(button.props.accessibilityRole).toBe("button");
  expect(styleOf(button)).toMatchObject({ height: 32, borderRadius: 16 });
  expect(touchHeight(button)).toBeGreaterThanOrEqual(44);
  expect(nodes(tree, "Lucide:Plus")[0]?.props).toMatchObject({
    size: 14,
    strokeWidth: 1.75,
  });
  const [label] = nodes(tree, "Text");
  expect(styleOf(label!)).toMatchObject({
    fontSize: 15,
    fontWeight: "600",
    color: env.theme.colors.tint,
  });
  expect(nodes(tree, "GlassView")[0]?.props.tintColor).toBe(
    env.theme.tokens.primaryGlassSoft,
  );
  (button.props.onPress as () => void)();
  expect(pressed).toEqual(["link"]);
});

test("the text variant of a small button is a plain 44 pt tint label with no glass, and it can be disabled", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const tree = draw(PillButton, {
      label: "Copy code",
      icon: "copy",
      variant: "text",
      onPress: noop,
    });
    const button = pressable(tree, "Copy code");
    expect(touchHeight(button)).toBeGreaterThanOrEqual(44);
    expect(nodes(tree, "GlassView")).toHaveLength(0);
    expect(nodes(tree, "Lucide:Copy")).toHaveLength(1);
    expect(decorations(tree)).toEqual([]);
  }
  useThemeKind("ios-glass");
  const off = draw(PillButton, {
    label: "Link",
    disabled: true,
    onPress: noop,
  });
  expect(pressable(off, "Link").props.accessibilityState).toEqual({
    disabled: true,
  });
  expect(pressable(off, "Link").props.disabled).toBe(true);
});

test("a round tile holds a glyph or a step's number in the tint wash, and is decoration for screen readers", () => {
  useThemeKind("ios-glass");
  const glyph = draw(IconTile, { icon: "lock", round: true });
  const [tile] = nodes(glyph, "View");
  expect(tile?.props).toMatchObject({
    accessible: false,
    accessibilityElementsHidden: true,
  });
  expect(styleOf(tile!)).toMatchObject({
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: env.theme.colors.tintContainer,
  });
  expect(nodes(glyph, "Lucide:Lock")[0]?.props.size).toBe(18);
  const numbered = draw(IconTile, { label: "2", round: true, size: 28 });
  expect(text(numbered)).toBe("2");
  expect(styleOf(nodes(numbered, "View")[0]!)).toMatchObject({
    width: 28,
    borderRadius: 14,
  });
  expect(styleOf(nodes(numbered, "Text")[0]!).color).toBe(
    env.theme.colors.label,
  );
  // Without `round` it is the list row's tile: 30 pt with an 8 pt radius on iOS.
  expect(
    styleOf(nodes(draw(IconTile, { icon: "lock" }), "View")[0]!),
  ).toMatchObject({
    width: 30,
    borderRadius: 8,
  });
  useThemeKind("android");
  expect(
    styleOf(nodes(draw(IconTile, { icon: "lock", round: true }), "View")[0]!),
  ).toMatchObject({ width: 36, backgroundColor: "#9EF0F8" });
});

test("an app tile is a 44 pt rounded square in the network's colour with its generic glyph", () => {
  useThemeKind("ios-glass");
  for (const [network, colour, glyph] of [
    ["whatsapp", "#168A4A", "MessageCircle"],
    ["instagram", "#C1356F", "Camera"],
    ["facebook_messenger", "#0A6CF0", "Zap"],
  ] as const) {
    const tree = draw(NetworkTile, { network });
    expect(styleOf(nodes(tree, "View")[0]!)).toMatchObject({
      width: 44,
      height: 44,
      borderRadius: 11,
      backgroundColor: colour,
    });
    expect(nodes(tree, `Lucide:${glyph}`)[0]?.props.size).toBe(22);
    expect(nodes(tree, "View")[0]?.props.accessibilityElementsHidden).toBe(
      true,
    );
  }
});

test("a field row labels its field, speaks that label, and asks the keyboard and autofill for what the field is", () => {
  useThemeKind("ios-glass");
  const tree = draw(FieldRow, {
    label: "Phone number",
    kind: "phone",
    placeholder: "12-345 6789",
    value: "",
    maxLength: 20,
    onChangeText: noop,
    onSubmit: noop,
  });
  const [input] = nodes(tree, "TextInput");
  expect(input?.props).toMatchObject({
    accessibilityLabel: "Phone number",
    keyboardType: "phone-pad",
    autoComplete: "tel-national",
    placeholder: "12-345 6789",
    maxLength: 20,
    returnKeyType: "done",
    editable: true,
  });
  expect(text(tree)).toContain("Phone number");
  expect(styleOf(input!)).toMatchObject({
    fontSize: 17,
    color: env.theme.colors.label,
  });
  expect(styleOf(nodes(tree, "View")[0]!).minHeight).toBe(60);
  const name = draw(FieldRow, {
    label: "Name",
    kind: "name",
    value: "A",
    onChangeText: noop,
  });
  expect(nodes(name, "TextInput")[0]?.props).toMatchObject({
    autoCapitalize: "words",
    autoComplete: "name",
    returnKeyType: "default",
  });
  const secret = draw(FieldRow, {
    label: "Password",
    kind: "secret",
    stacked: true,
    value: "",
    onChangeText: noop,
  });
  expect(nodes(secret, "TextInput")[0]?.props).toMatchObject({
    secureTextEntry: true,
    autoCorrect: false,
  });
  // A stacked field puts its label above, in the caption size.
  expect(styleOf(nodes(secret, "Text")[0]!).fontSize).toBe(13);
  expect(styleOf(nodes(secret, "View")[0]!).flexDirection).toBeUndefined();
});

test("a field row reports typing and its return key, and a disabled one cannot be edited", () => {
  useThemeKind("ios-glass");
  const typed: string[] = [];
  let submitted = 0;
  const tree = draw(FieldRow, {
    label: "Name",
    value: "",
    onChangeText: (value: string) => typed.push(value),
    onSubmit: () => submitted++,
  });
  const [input] = nodes(tree, "TextInput");
  (input?.props.onChangeText as (value: string) => void)("Aisha");
  (input?.props.onSubmitEditing as () => void)();
  expect(typed).toEqual(["Aisha"]);
  expect(submitted).toBe(1);
  const off = draw(FieldRow, {
    label: "Name",
    value: "x",
    disabled: true,
    onChangeText: noop,
  });
  expect(nodes(off, "TextInput")[0]?.props.editable).toBe(false);
});

test("the page indicator stretches the current page's dot in the tint colour, and every dot is a named 44 pt tab", () => {
  useThemeKind("ios-glass");
  const chosen: number[] = [];
  const tree = draw(PageDots, {
    count: 3,
    current: 1,
    onSelect: (page: number) => chosen.push(page),
  });
  const tabs = nodes(tree, "Pressable");
  expect(tabs.map((tab) => tab.props.accessibilityLabel)).toEqual([
    "Page 1 of 3",
    "Page 2 of 3",
    "Page 3 of 3",
  ]);
  expect(tabs.map((tab) => tab.props.accessibilityState)).toEqual([
    { selected: false },
    { selected: true },
    { selected: false },
  ]);
  for (const tab of tabs) expect(touchHeight(tab)).toBeGreaterThanOrEqual(44);
  const dots = tabs.map((tab) =>
    styleOf(nodes(tab.props.children, "View")[0]!),
  );
  expect(dots.map((dot) => dot.width)).toEqual([8, 22, 8]);
  expect(dots[1]?.backgroundColor).toBe(env.theme.colors.tint);
  expect(dots[0]?.backgroundColor).toBe(env.theme.colors.labelTertiary);
  (tabs[2]?.props.onPress as () => void)();
  expect(chosen).toEqual([2]);
});

test("every page dot gives press feedback and keeps a full touch target: it dims on iOS, ripples past the dot on Android", () => {
  useThemeKind("ios");
  const dot = nodes(
    draw(PageDots, { count: 3, current: 0, onSelect: noop }),
    "Pressable",
  )[1]!;
  expect(pressedStyle(dot).opacity).toBe(0.6);
  expect(dot.props.android_ripple).toBeUndefined();
  expect(touchHeight(dot)).toBeGreaterThanOrEqual(44);
  useThemeKind("android");
  const android = nodes(
    draw(PageDots, { count: 3, current: 0, onSelect: noop }),
    "Pressable",
  )[1]!;
  expect(pressedStyle(android).opacity).toBeUndefined();
  expect(android.props.android_ripple).toEqual({
    color: env.theme.tokens.pressed,
    borderless: true,
  });
  expect(touchHeight(android)).toBeGreaterThanOrEqual(48);
});

test("a progress bar is a determinate bar with its percentage spoken, clamped to 0 to 100", () => {
  useThemeKind("ios-glass");
  const half = draw(ProgressBar, {
    value: 0.73,
    label: "WhatsApp import progress",
  });
  const [bar, fill] = nodes(half, "View");
  expect(bar?.props).toMatchObject({
    accessibilityRole: "progressbar",
    accessibilityLabel: "WhatsApp import progress",
    accessibilityValue: { min: 0, max: 100, now: 73 },
  });
  expect(styleOf(fill!).width).toBe("73%");
  expect(
    nodes(draw(ProgressBar, { value: 4, label: "x" }), "View")[0]?.props
      .accessibilityValue,
  ).toMatchObject({ now: 100 });
  expect(
    nodes(draw(ProgressBar, { value: -1, label: "x" }), "View")[0]?.props
      .accessibilityValue,
  ).toMatchObject({ now: 0 });
});

test("the progress ring draws the arc for its share, shows the figure and caption inside, and speaks them together", () => {
  useThemeKind("ios-glass");
  const ring = draw(ProgressRing, {
    value: 0.5,
    figure: "138",
    caption: "of 185 messages",
    label: "Imported 138 of 185 messages",
  });
  const [outer] = nodes(ring, "View");
  expect(outer?.props).toMatchObject({
    accessibilityRole: "progressbar",
    accessibilityLabel: "Imported 138 of 185 messages",
    accessibilityValue: { min: 0, max: 100, now: 50 },
  });
  expect(styleOf(outer!)).toMatchObject({ width: 120, height: 120 });
  const circles = nodes(ring, "Circle");
  expect(circles).toHaveLength(2);
  const radius = 55;
  const circumference = 2 * Math.PI * radius;
  expect(circles[1]?.props.strokeDasharray).toBe(
    `${String(circumference / 2)} ${String(circumference)}`,
  );
  expect(circles[1]?.props.stroke).toBe(env.theme.colors.tint);
  expect(text(ring)).toContain("138");
  expect(text(ring)).toContain("of 185 messages");
  const [figure] = nodes(ring, "Text");
  expect(styleOf(figure!).fontSize).toBe(34);
  // Nothing imported yet draws the track only, not a dot.
  expect(
    nodes(
      draw(ProgressRing, { value: 0, figure: "0", caption: "x", label: "x" }),
      "Circle",
    ),
  ).toHaveLength(1);
});

test("Continue with Apple is the system's own button: the Continue wording, black, as round as the primary button", () => {
  useThemeKind("ios-glass");
  const pressed: string[] = [];
  const tree = draw(AppleSignInButton, {
    onPress: () => pressed.push("apple"),
  });
  const [button] = nodes(tree, "AppleAuthenticationButton");
  expect(button?.props).toMatchObject({
    buttonType: 1,
    buttonStyle: 2,
    cornerRadius: 26,
  });
  expect(everyNode(tree)).toHaveLength(1);
  const style = styleOf(button!);
  expect(style.height).toBe(52);
  expect(style.opacity).toBe(1);
  (button?.props.onPress as () => void)();
  expect(pressed).toEqual(["apple"]);
  const busy = nodes(
    draw(AppleSignInButton, {
      onPress: () => pressed.push("again"),
      disabled: true,
    }),
    "AppleAuthenticationButton",
  )[0];
  expect(styleOf(busy!).opacity).toBe(0.5);
  (busy?.props.onPress as () => void)();
  expect(pressed).toEqual(["apple"]);
});

test("Continue with Google keeps Google's artwork: a white button with one thin edge, the four-colour G and a black label", () => {
  useThemeKind("ios-glass");
  const pressed: string[] = [];
  const tree = draw(GoogleSignInButton, {
    onPress: () => pressed.push("google"),
  });
  const [outer] = nodes(tree, "View");
  expect(styleOf(outer!)).toMatchObject({
    backgroundColor: "#FFFFFF",
    borderWidth: 1,
    borderRadius: 26,
  });
  // It is the one bordered control: nothing else in it has a border or a shadow.
  expect(decorations(tree)).toEqual(["borderWidth", "borderColor"]);
  const button = pressable(tree, "Continue with Google");
  // 52 pt with its 1 pt edge on each side.
  expect(touchHeight(button)).toBe(50);
  expect(text(tree)).toBe("Continue with Google");
  expect(styleOf(nodes(tree, "Text")[0]!).color).toBe("#000000");
  expect(nodes(tree, "Path").map((path) => path.props.fill)).toEqual([
    "#4285F4",
    "#34A853",
    "#FBBC05",
    "#EA4335",
  ]);
  expect(nodes(tree, "View")[1]?.props).toMatchObject({
    accessible: false,
    accessibilityElementsHidden: true,
  });
  (button.props.onPress as () => void)();
  expect(pressed).toEqual(["google"]);
  const busy = pressable(
    draw(GoogleSignInButton, { onPress: noop, disabled: true }),
    "Continue with Google",
  );
  expect(busy.props.accessibilityState).toEqual({ disabled: true });
  useThemeKind("android");
  expect(
    styleOf(nodes(draw(GoogleSignInButton, { onPress: noop }), "View")[0]!)
      .borderRadius,
  ).toBe(20);
});

test("the bottom dock floats its stack over a fade on iOS and sits in a flat tonal bar on Android", () => {
  useThemeKind("ios-glass");
  const ios = draw(BottomDock, { extraHeight: 60, children: "stack" });
  const fade = nodes(ios, "View").find((node) =>
    String(styleOf(node).experimental_backgroundImage).startsWith(
      "linear-gradient",
    ),
  );
  expect(styleOf(fade!)).toMatchObject({ bottom: 0, height: 90 + 34 + 60 });
  const stack = nodes(ios, "View").find(
    (node) =>
      styleOf(node).position === "absolute" && styleOf(node).left === 16,
  );
  expect(styleOf(stack!)).toMatchObject({ bottom: 42, right: 16, gap: 8 });
  expect(text(ios)).toBe("stack");
  useThemeKind("android");
  const android = draw(BottomDock, { children: "stack" });
  const [bar] = nodes(android, "View");
  expect(styleOf(bar!)).toMatchObject({
    minHeight: 80 + 34,
    backgroundColor: "#E3E9EA",
    bottom: 0,
    position: "absolute",
  });
  expect(nodes(android, "GlassView")).toHaveLength(0);
  for (const kind of KINDS) {
    useThemeKind(kind);
    expect(decorations(draw(BottomDock, { children: "x" }))).toEqual([]);
  }
});

test("a top bar can hold a plain text action, which is spoken and 44 pt high", () => {
  useThemeKind("ios-glass");
  const tree = draw(ScreenHeader, {
    leading: { label: "Back", icon: "back", onPress: noop },
    trailing: [{ label: "Skip", text: "Skip", onPress: noop }],
  });
  const skip = pressable(tree, "Skip");
  expect(touchHeight(skip)).toBeGreaterThanOrEqual(44);
  expect(text(skip)).toBe("Skip");
  expect(styleOf(nodes(skip.props.children, "Text")[0]!).color).toBe(
    env.theme.colors.tint,
  );
  // The back control is still a round glass button, and Skip is not one.
  expect(styleOf(pressable(tree, "Back"))).toMatchObject({
    width: 44,
    borderRadius: 22,
  });
  expect(styleOf(skip).width).toBeUndefined();
});

const PAGE = {
  title: "Link Your Chat Apps",
  subtitle: "Pick the apps you chat on.",
  actions: { primary: { label: "Continue", onPress: noop } },
};

test("a first-run page puts the title 66 pt under the status bar, the subtitle 12 pt below it in two lines of room, and the list 24 pt under that", () => {
  useThemeKind("ios-glass");
  const tree = draw(FirstRunPage, { ...PAGE, children: "list" });
  const [scroll] = nodes(tree, "ScrollView");
  const content = scroll?.props.contentContainerStyle as Record<string, number>;
  expect(content).toMatchObject({ paddingTop: 54 + 66, paddingHorizontal: 20 });
  expect(content.paddingBottom).toBe(90 + 34);
  const title = nodes(tree, "Text")[0]!;
  expect(styleOf(title)).toMatchObject({
    fontSize: 34,
    lineHeight: 41,
    fontWeight: "700",
  });
  expect(title.props.accessibilityRole).toBe("header");
  const subtitle = nodes(tree, "View").find(
    (node) => styleOf(node).minHeight === 44,
  );
  expect(styleOf(subtitle!)).toMatchObject({ marginTop: 12, minHeight: 44 });
  const list = nodes(tree, "View").find(
    (node) => styleOf(node).marginTop === 24,
  );
  expect(text(list)).toBe("list");
  expect(pressable(tree, "Continue")).toBeDefined();
});

test("a first-run page holds its illustration in a fixed 280 pt box 32 pt below the subtitle, scaled down on a narrow phone, and hides it from screen readers", () => {
  useThemeKind("ios-glass");
  const wide = draw(FirstRunPage, { ...PAGE, illustration: "art" });
  const box = nodes(wide, "View").find(
    (node) => styleOf(node).marginTop === 32,
  );
  expect(box?.props).toMatchObject({
    accessible: false,
    accessibilityElementsHidden: true,
  });
  expect(styleOf(box!).height).toBe(280);
  const inner = nodes(box!.props.children, "View")[0];
  expect(styleOf(inner!)).toMatchObject({
    width: 350,
    height: 280,
    transformOrigin: "top",
  });
  expect((styleOf(inner!).transform as { scale: number }[])[0]?.scale).toBe(1);
  env.window.width = 360;
  const narrow = draw(FirstRunPage, { ...PAGE, illustration: "art" });
  const narrowBox = nodes(narrow, "View").find(
    (node) => styleOf(node).marginTop === 32,
  );
  const scale = (360 - 40) / 350;
  expect(styleOf(narrowBox!).height).toBeCloseTo(280 * scale, 5);
  expect(
    (
      styleOf(nodes(narrowBox!.props.children, "View")[0]!).transform as {
        scale: number;
      }[]
    )[0]?.scale,
  ).toBeCloseTo(scale, 5);
  env.window.width = 390;
});

test("a page with a secondary button clears both buttons, and a page with a custom dock clears the dock", () => {
  useThemeKind("ios-glass");
  const two = draw(FirstRunPage, {
    ...PAGE,
    actions: {
      primary: { label: "Create Space", onPress: noop },
      secondary: { label: "Maybe later", onPress: noop },
    },
  });
  const content = nodes(two, "ScrollView")[0]?.props
    .contentContainerStyle as Record<string, number>;
  expect(content.paddingBottom).toBe(90 + 34 + 52 + 8);
  const docked = draw(FirstRunPage, {
    title: "All Your Chats",
    dock: createElement("Dock", {}),
    dockHeight: 156,
  });
  const dockContent = nodes(docked, "ScrollView")[0]?.props
    .contentContainerStyle as Record<string, number>;
  expect(dockContent.paddingBottom).toBe(34 + 156 + 24);
  expect(nodes(docked, "Dock")).toHaveLength(1);
  expect(nodes(docked, "Pressable")).toHaveLength(0);
});

test("the back button, the Skip action and the app's name sit in the top bar; the page indicator sits 16 pt above the button", () => {
  useThemeKind("ios-glass");
  const tree = draw(FirstRunPage, {
    ...PAGE,
    onBack: noop,
    backLabel: "Previous page",
    skip: { label: "Skip", onPress: noop },
    topLeft: "name",
    pager: "dots",
  });
  expect(pressable(tree, "Previous page")).toBeDefined();
  expect(pressable(tree, "Skip")).toBeDefined();
  const brand = nodes(tree, "View").find(
    (node) => text(node) === "name" && styleOf(node).top === 58,
  );
  expect(styleOf(brand!)).toMatchObject({
    left: 20,
    height: 44,
    position: "absolute",
  });
  const pager = nodes(tree, "View").find(
    (node) => text(node) === "dots" && styleOf(node).bottom !== undefined,
  );
  // 34 inset + 8 + 52 button + 16 gap, with the 8 pt dot's middle 4 pt up, in a 44 pt box.
  expect(styleOf(pager!).bottom).toBe(34 + 8 + 52 + 16 + 4 - 22);
});

test("on Android the header sits in the page above the content, the title follows it at once, and the pager clears the 80 pt bar", () => {
  useThemeKind("android");
  const tree = draw(FirstRunPage, {
    ...PAGE,
    onBack: noop,
    pager: "dots",
  }) as { props: { children: unknown[] } };
  const [root] = nodes(tree, "View");
  const order = everyNode(root!.props.children).map((node) =>
    String(node.type),
  );
  expect(order.indexOf("ScrollView")).toBeGreaterThan(
    order.indexOf("Pressable"),
  );
  const content = nodes(tree, "ScrollView")[0]?.props
    .contentContainerStyle as Record<string, number>;
  expect(content.paddingTop).toBe(12);
  expect(content.paddingBottom).toBe(80 + 34);
  const pager = nodes(tree, "View").find((node) => text(node) === "dots");
  expect(styleOf(pager!).bottom).toBe(80 + 34 + 8 + 4 - 22);
  expect(nodes(tree, "GlassView")).toHaveLength(0);
});

test("no first-run primitive draws a shadow, border or elevation, on any platform", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    for (const tree of [
      draw(PillButton, { label: "Link", icon: "add", onPress: noop }),
      draw(IconTile, { icon: "lock", round: true }),
      draw(NetworkTile, { network: "whatsapp" }),
      draw(FieldRow, { label: "Name", value: "", onChangeText: noop }),
      draw(PageDots, { count: 3, current: 0, onSelect: noop }),
      draw(ProgressBar, { value: 0.5, label: "x" }),
      draw(ProgressRing, { value: 0.5, figure: "1", caption: "x", label: "x" }),
      draw(FirstRunPage, {
        ...PAGE,
        onBack: noop,
        skip: { label: "Skip", onPress: noop },
      }),
    ])
      expect(decorations(tree)).toEqual([]);
  }
});
