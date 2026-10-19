import { expect, test } from "bun:test";
import {
  createElement,
  decorations,
  draw,
  env,
  everyNode,
  load,
  modifierOf,
  modifiersOf,
  nodes,
  symbols,
  pressable,
  pressedStyle,
  styleOf,
  text,
  touchHeight,
  useThemeKind,
  type Node,
  type ThemeKind,
} from "./ui.support";
import { ICONS } from "../../../packages/client/messenger/src/ui/icons";

// The primitives the first run added or extended (UI-08).

const Text = await load("components/Text.tsx", "Text");
const PillButton = await load("components/PillButton.tsx", "PillButton");
const IconTile = await load("components/IconTile.tsx", "IconTile");
const PageDots = await load("components/PageDots.tsx", "PageDots");
const ProgressBar = await load("components/ProgressBar.tsx", "ProgressBar");
const AppleSignInButton = await load(
  "components/AppleSignInButton.tsx",
  "AppleSignInButton",
);
const GoogleSignInButton = await load(
  "components/GoogleSignInButton.tsx",
  "GoogleSignInButton",
);
const BottomDock = await load("components/BottomDock.tsx", "BottomDock");
const FirstRunPage = await load("shell/FirstRunPage.tsx", "FirstRunPage");
const FormSection = await load("form/FormSection.tsx", "FormSection");
const FormRow = await load("form/FormRow.tsx", "FormRow");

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
    backgroundColor: env.theme.tokens.accent,
  });
  expect(symbols(glyph, "lock")[0]?.props.size).toBe(18);
  const numbered = draw(IconTile, { label: "2", round: true, size: 28 });
  expect(text(numbered)).toBe("2");
  expect(styleOf(nodes(numbered, "View")[0]!)).toMatchObject({
    width: 28,
    borderRadius: 14,
  });
  expect(styleOf(nodes(numbered, "Text")[0]!).color).toBe(
    env.theme.tokens.foreground,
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
  ).toMatchObject({ width: 36, backgroundColor: "#DCDCDC" });
});

test("the page indicator draws round dots as the platforms do, the current page's in the tint colour, and every dot is a named touch target", () => {
  for (const kind of ["ios", "android"] as const) {
    useThemeKind(kind);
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
    for (const tab of tabs)
      expect(touchHeight(tab)).toBeGreaterThanOrEqual(env.theme.size.hit);
    const dots = tabs.map((tab) =>
      styleOf(nodes(tab.props.children, "View")[0]!),
    );
    // Every dot is the same size: the current page is told by colour, not by a stretched pill.
    expect(dots.map((dot) => dot.width)).toEqual([8, 8, 8]);
    expect(dots.map((dot) => dot.borderRadius)).toEqual([4, 4, 4]);
    expect(dots[1]?.backgroundColor).toBe(env.theme.tokens.primary);
    expect(dots[0]?.backgroundColor).toBe(env.theme.tokens.subtle);
    (tabs[2]?.props.onPress as () => void)();
    expect(chosen).toEqual([2]);
  }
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

test("a progress bar is the native determinate bar with its percentage spoken, clamped to 0 to 100", () => {
  useThemeKind("ios-glass");
  const half = draw(ProgressBar, {
    value: 0.73,
    label: "WhatsApp import progress",
    layout: { flex: 1 },
  });
  const [bar] = nodes(half, "View");
  expect(bar?.props).toMatchObject({
    accessible: true,
    accessibilityRole: "progressbar",
    accessibilityLabel: "WhatsApp import progress",
    accessibilityValue: { min: 0, max: 100, now: 73 },
    style: { flex: 1 },
  });
  // The system progress view in the tint, as tall as it is by itself; the screen's layout places the wrapper.
  const [view] = nodes(half, "ProgressView");
  expect(view?.props.value).toBe(0.73);
  expect(modifierOf(view!, "progressViewStyle").style).toBe("linear");
  expect(modifierOf(view!, "tint").tint).toBe(env.theme.tokens.primary);
  expect(nodes(half, "SwiftHost")[0]?.props.matchContents).toEqual({
    vertical: true,
  });
  const value = (props: r<Record<string, unknown>>) =>
    nodes(draw(ProgressBar, props), "View")[0]?.props.accessibilityValue;
  expect(value({ value: 4, label: "x" })).toMatchObject({ now: 100 });
  expect(value({ value: -1, label: "x" })).toMatchObject({ now: 0 });
  expect(
    nodes(draw(ProgressBar, { value: 4, label: "x" }), "ProgressView")[0]?.props
      .value,
  ).toBe(1);
  useThemeKind("android-dark");
  const android = draw(ProgressBar, { value: 0.25, label: "x" });
  const [linear] = nodes(android, "LinearProgress");
  expect(linear?.props).toMatchObject({
    progress: 0.25,
    color: "#EDEDED",
    trackColor: "#262626",
  });
  expect(nodes(android, "ProgressView")).toHaveLength(0);
});

test("a progress bar with no value is the native indeterminate bar: it reads as busy, with no percentage", () => {
  useThemeKind("ios-glass");
  const ios = draw(ProgressBar, { value: null, label: "WhatsApp import" });
  const [bar] = nodes(ios, "View");
  expect(bar?.props).toMatchObject({
    accessible: true,
    accessibilityRole: "progressbar",
    accessibilityLabel: "WhatsApp import",
    accessibilityState: { busy: true },
  });
  expect(bar?.props.accessibilityValue).toBeUndefined();
  const [view] = nodes(ios, "ProgressView");
  expect("value" in (view?.props ?? {})).toBe(false);
  expect(modifierOf(view!, "progressViewStyle").style).toBe("linear");
  useThemeKind("android");
  const android = draw(ProgressBar, { value: null, label: "x" });
  expect("progress" in (nodes(android, "LinearProgress")[0]?.props ?? {})).toBe(
    false,
  );
});

test("Continue with Apple is the system's own button: the Continue wording, black on the light page and white on the dark one, as round as the primary button", () => {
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
  // On the dark page it is Apple's white button, so it never sinks into the page.
  useThemeKind("ios-dark");
  const [white] = nodes(
    draw(AppleSignInButton, { onPress: noop }),
    "AppleAuthenticationButton",
  );
  expect(white?.props.buttonStyle).toBe(0);
});

test("on iOS Continue with Google is the system's Liquid Glass button with Google's G and the label, and no border", () => {
  for (const kind of ["ios-glass", "ios-dark"] as const) {
    useThemeKind(kind);
    const pressed: string[] = [];
    const tree = draw(GoogleSignInButton, {
      onPress: () => pressed.push("google"),
    });
    const [button] = nodes(tree, "SwiftButton");
    expect(modifierOf(button!, "buttonStyle").style).toBe("glass");
    expect(modifierOf(button!, "controlSize").size).toBe("large");
    expect(modifierOf(button!, "accessibilityLabel").label).toBe(
      "Continue with Google",
    );
    expect(modifierOf(button!, "disabled").disabled).toBe(false);
    expect(nodes(tree, "SwiftText").map(text)).toEqual([
      "Continue with Google",
    ]);
    expect(nodes(tree, "Path").map((path) => path.props.fill)).toEqual([
      "#4285F4",
      "#34A853",
      "#FBBC05",
      "#EA4335",
    ]);
    // Glass is the button's own look: no border, fill or shadow of the app's.
    expect(decorations(tree)).toEqual([]);
    (button?.props.onPress as () => void)();
    expect(pressed).toEqual(["google"]);
  }
  const [busy] = nodes(
    draw(GoogleSignInButton, { onPress: noop, disabled: true }),
    "SwiftButton",
  );
  expect(modifierOf(busy!, "disabled").disabled).toBe(true);
});

test("on Android Continue with Google keeps Google's artwork: its white button with one thin edge, the four-colour G and a dark label", () => {
  useThemeKind("android");
  const pressed: string[] = [];
  const tree = draw(GoogleSignInButton, {
    onPress: () => pressed.push("google"),
  });
  const [outer] = nodes(tree, "View");
  // The bottom action's medium button: 56 dp tall, fully rounded (ui.md 1.10).
  expect(styleOf(outer!)).toMatchObject({
    backgroundColor: "#FFFFFF",
    borderWidth: 1,
    borderColor: "#747775",
    borderRadius: 28,
  });
  // It is the one bordered control: nothing else in it has a border or a shadow.
  expect(decorations(tree)).toEqual(["borderWidth", "borderColor"]);
  const button = pressable(tree, "Continue with Google");
  expect(styleOf(button).height).toBe(54);
  expect(text(tree)).toBe("Continue with Google");
  expect(styleOf(nodes(tree, "Text")[0]!).color).toBe("#1F1F1F");
  expect(nodes(tree, "Path").map((path) => path.props.fill)).toEqual([
    "#4285F4",
    "#34A853",
    "#FBBC05",
    "#EA4335",
  ]);
  (button.props.onPress as () => void)();
  expect(pressed).toEqual(["google"]);
  const busy = pressable(
    draw(GoogleSignInButton, { onPress: noop, disabled: true }),
    "Continue with Google",
  );
  expect(busy.props.accessibilityState).toEqual({ disabled: true });
});

test("on Android Continue with Google has its dark variant in dark mode: Google's dark fill, edge and pale label, the same G", () => {
  useThemeKind("android-dark");
  const tree = draw(GoogleSignInButton, { onPress: noop });
  expect(styleOf(nodes(tree, "View")[0]!)).toMatchObject({
    backgroundColor: "#131314",
    borderColor: "#8E918F",
    borderWidth: 1,
  });
  expect(styleOf(nodes(tree, "Text")[0]!).color).toBe("#E3E3E3");
});

test("the bottom dock is a row of the page under the content, in flow, with no fade or overlay, kept clear of the home indicator", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const tree = draw(BottomDock, { children: "stack" });
    const [dock] = nodes(tree, "View");
    // Android keeps the bottom action rule of ui.md 1.10: 16 dp above the navigation bar.
    const edge = kind.startsWith("android") ? 16 : 8;
    expect(styleOf(dock!)).toMatchObject({
      paddingHorizontal: 16,
      paddingTop: edge,
      paddingBottom: 34 + edge,
      gap: 8,
    });
    expect(styleOf(dock!).position).toBeUndefined();
    expect(text(tree)).toBe("stack");
    expect(
      everyNode(tree).some(
        (node) => styleOf(node).experimental_backgroundImage !== undefined,
      ),
    ).toBe(false);
    expect(nodes(tree, "GlassView")).toHaveLength(0);
    expect(decorations(tree)).toEqual([]);
  }
});

const PAGE = {
  title: "Link Your Chat Apps",
  subtitle: "Pick the apps you chat on.",
  actions: { primary: { label: "Continue", onPress: noop } },
};

/** The bar items declared on one side of the native bar. */
function toolbar(tree: unknown, placement: "left" | "right"): Node | undefined {
  return nodes(tree, "Stack.Toolbar").find(
    (node) => node.props.placement === placement,
  );
}

test("a first-run page gives the title to the system's bar and draws none; the subtitle and the list scroll under the bar by the system's own inset", () => {
  useThemeKind("ios-glass");
  const tree = draw(FirstRunPage, { ...PAGE, children: "list" });
  const [screen] = nodes(tree, "Stack.Screen");
  expect(screen?.props.options).toEqual({ title: "Link Your Chat Apps" });
  const [scroll] = nodes(tree, "ScrollView");
  // The system starts the content below the large title; no offset of ours is added to the status bar's inset.
  expect(scroll?.props.contentInsetAdjustmentBehavior).toBe("automatic");
  // The words line up with the large title, at the system's layout margin (16 on this phone; DR-09).
  expect(scroll?.props.contentContainerStyle).toEqual({
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 20,
  });
  // The words are the bar's, not the page's, and nothing is a fixed box around text.
  expect(nodes(tree, "Text").map(text)).toEqual(["Pick the apps you chat on."]);
  expect(everyNode(tree).some((node) => styleOf(node).minHeight === 44)).toBe(
    false,
  );
  expect(
    nodes(tree, "View").find((node) => styleOf(node).marginTop === 24),
  ).toBeDefined();
  expect(pressable(tree, "Continue")).toBeDefined();
});

test("Skip is a bar button on the trailing side, spoken by its word, and a page without one has no trailing items", () => {
  useThemeKind("ios-glass");
  const skipped: string[] = [];
  const tree = draw(FirstRunPage, {
    ...PAGE,
    skip: { label: "Skip", onPress: () => skipped.push("skip") },
  });
  const [skip] = nodes(toolbar(tree, "right"), "Stack.Toolbar.Button");
  expect(skip?.props).toMatchObject({ accessibilityLabel: "Skip" });
  expect(text(skip)).toBe("Skip");
  (skip?.props.onPress as () => void)();
  expect(skipped).toEqual(["skip"]);
  // Skip is not drawn in the page, and a page that has none declares no bar items.
  expect(pressable(tree, "Continue")).toBeDefined();
  expect(toolbar(draw(FirstRunPage, PAGE), "right")).toBeUndefined();
  expect(toolbar(draw(FirstRunPage, PAGE), "left")).toBeUndefined();
  // Android: the router's toolbar button draws only icons, so Skip is an M3 text button in the top app bar.
  useThemeKind("android");
  const android = draw(FirstRunPage, {
    ...PAGE,
    skip: { label: "Skip", onPress: () => skipped.push("skip") },
  });
  const right = toolbar(android, "right");
  expect(nodes(right, "Stack.Toolbar.Button")).toHaveLength(0);
  const [word] = nodes(right, "TextButton");
  expect(text(word)).toBe("Skip");
  (word?.props.onClick as () => void)();
  expect(skipped).toEqual(["skip", "skip"]);
});

test("a page keeps the system's back unless it steps back through stages of its own, and then its back is a bar button and the swipe is off", () => {
  useThemeKind("ios-glass");
  const plain = draw(FirstRunPage, PAGE);
  expect(nodes(plain, "Stack.Screen")[0]?.props.options).toEqual({
    title: "Link Your Chat Apps",
  });
  const backed: string[] = [];
  const staged = draw(FirstRunPage, {
    ...PAGE,
    onBack: () => backed.push("stage"),
  });
  expect(nodes(staged, "Stack.Screen")[0]?.props.options).toEqual({
    title: "Link Your Chat Apps",
    headerBackVisible: false,
    gestureEnabled: false,
  });
  const [back] = nodes(toolbar(staged, "left"), "Stack.Toolbar.Button");
  expect(back?.props).toMatchObject({
    icon: ICONS.back.ios,
    accessibilityLabel: "Back",
  });
  (back?.props.onPress as () => void)();
  expect(backed).toEqual(["stage"]);
});

test("a page opened on its own from another screen is its stack's first: on iOS it shows a Back to that screen, nowhere else", () => {
  useThemeKind("ios-glass");
  env.native.routes.length = 0;
  const backOf = (tree: unknown) =>
    nodes(toolbar(tree, "left"), "Stack.Toolbar.Button")[0];
  // Opened from Settings: the first of its stack, with Settings to go back to.
  env.native.stack = { index: 0, canGoBack: true };
  const opened = draw(FirstRunPage, { ...PAGE, opened: true });
  expect(backOf(opened)?.props).toMatchObject({
    icon: ICONS.back.ios,
    accessibilityLabel: "Back",
  });
  (backOf(opened)?.props.onPress as () => void)();
  expect(env.native.routes).toEqual(["back"]);
  // In the first run the page is further down the stack: the system's own back button.
  env.native.stack = { index: 2, canGoBack: true };
  expect(backOf(draw(FirstRunPage, { ...PAGE, opened: true }))).toBeUndefined();
  // A page that is not opened that way never adds one, even at the root.
  env.native.stack = { index: 0, canGoBack: true };
  expect(backOf(draw(FirstRunPage, PAGE))).toBeUndefined();
  // Android's top app bar has its own Navigate up.
  useThemeKind("android");
  expect(backOf(draw(FirstRunPage, { ...PAGE, opened: true }))).toBeUndefined();
  env.native.stack = { index: 1, canGoBack: true };
});

test("the app's name leads the bar as a view, on the first page that has no back", () => {
  useThemeKind("ios-glass");
  const tree = draw(FirstRunPage, {
    ...PAGE,
    topLeft: createElement("View", {}),
  });
  const [view] = nodes(toolbar(tree, "left"), "Stack.Toolbar.View");
  expect(view).toBeDefined();
  expect(nodes(toolbar(tree, "left"), "Stack.Toolbar.Button")).toHaveLength(0);
  expect(
    (nodes(tree, "Stack.Screen")[0]?.props.options as object) ?? {},
  ).not.toHaveProperty("headerBackVisible");
});

test("the illustration is decoration under the subtitle, and the content follows it", () => {
  useThemeKind("ios-glass");
  const tree = draw(FirstRunPage, {
    ...PAGE,
    illustration: "art",
    children: "list",
  });
  const box = nodes(tree, "View").find((node) => text(node) === "art");
  expect(box?.props).toMatchObject({
    accessible: false,
    accessibilityElementsHidden: true,
  });
  expect(styleOf(box!)).toEqual({ marginTop: 32 });
  expect(
    nodes(tree, "View").find((node) => text(node) === "list"),
  ).toBeDefined();
});

test("a page of rows is a native form: the subtitle and the picture are its first block, the sections follow, and it is the page's own scroll view", () => {
  const sections = createElement(FormSection, {
    footer: "A note",
    children: createElement(FormRow, { title: "One" }),
  });
  const page = {
    ...PAGE,
    illustration: createElement("View", { testID: "art" }),
    form: sections,
  };
  useThemeKind("ios");
  const ios = draw(FirstRunPage, page);
  // The form is the scroll view, so the page has none of its own.
  expect(nodes(ios, "ScrollView")).toHaveLength(0);
  const [form] = nodes(ios, "Form");
  const [intro, rows] = nodes(form, "Section");
  expect(text(nodes(intro, "Text"))).toBe("Pick the apps you chat on.");
  expect(nodes(intro, "View").some((node) => node.props.testID === "art")).toBe(
    true,
  );
  // The intro has no card or separator, as an introduction in a system form has none.
  expect(
    modifiersOf(nodes(intro, "VStack")[0]!).map((modifier) => modifier.$type),
  ).toEqual(["listRowBackground", "listRowSeparator", "listRowInsets"]);
  expect(rows?.props.footer).toBeDefined();
  expect(text(rows)).toContain("One");
  // The buttons stay a row under the form, and the page is on the grouped background a form draws on: no seam shows around it.
  const order = everyNode(ios).map((node) => String(node.type));
  expect(order.indexOf("Form")).toBeLessThan(order.indexOf("SwiftButton"));
  expect(styleOf(nodes(ios, "View")[0]!).backgroundColor).toBe(
    env.theme.tokens.background,
  );
  useThemeKind("android");
  const android = draw(FirstRunPage, page);
  expect(nodes(android, "ScrollView")).toHaveLength(0);
  const [list] = nodes(android, "LazyColumn");
  // Android's first block is the page's large title, then the words.
  expect(text(nodes(list, "Text"))).toBe(
    `${String(page.title)}Pick the apps you chat on.`,
  );
  expect(nodes(list, "ListItem")).toHaveLength(1);
});

test("a page with plain content keeps its scroll view and the page colour, and a form page without words or picture has no intro block", () => {
  useThemeKind("ios");
  const plain = draw(FirstRunPage, { ...PAGE, children: "list" });
  expect(nodes(plain, "Form")).toHaveLength(0);
  expect(styleOf(nodes(plain, "View")[0]!).backgroundColor).toBe(
    env.theme.tokens.background,
  );
  const bare = draw(FirstRunPage, {
    title: "All Set",
    form: createElement(FormSection, {
      children: createElement(FormRow, { title: "One" }),
    }),
  });
  expect(nodes(nodes(bare, "Form")[0], "Section")).toHaveLength(1);
});

test("the buttons are a row under the content: the primary with the glass secondary above it on iOS, a text one on Android, and a custom dock in their place", () => {
  useThemeKind("ios-glass");
  const two = {
    ...PAGE,
    actions: {
      primary: { label: "Create Space", onPress: noop },
      secondary: { label: "Maybe later", onPress: noop },
    },
  };
  const ios = draw(FirstRunPage, two);
  const order = everyNode(ios).map((node) => String(node.type));
  expect(order.indexOf("ScrollView")).toBeLessThan(
    order.indexOf("SwiftButton"),
  );
  const [maybe, create] = nodes(ios, "SwiftButton");
  expect(modifierOf(maybe!, "buttonStyle").style).toBe("glass");
  expect(modifierOf(create!, "buttonStyle").style).toBe("glassProminent");
  // Both are glass and neighbours, so they share one glass container in one host.
  expect(nodes(ios, "GlassEffectContainer")).toHaveLength(1);
  expect(
    nodes(nodes(ios, "GlassEffectContainer")[0], "SwiftButton"),
  ).toHaveLength(2);
  // The content does not clear a floating layer: it ends where the buttons begin.
  expect(
    nodes(ios, "ScrollView")[0]?.props.contentContainerStyle,
  ).toMatchObject({ paddingBottom: 20 });
  useThemeKind("android");
  const android = draw(FirstRunPage, two);
  expect(nodes(android, "TextButton")).toHaveLength(1);
  expect(nodes(android, "ComposeButton")).toHaveLength(1);
  const docked = draw(FirstRunPage, {
    title: "All Your Chats",
    dock: createElement("Dock", {}),
  });
  expect(nodes(docked, "Dock")).toHaveLength(1);
  expect(nodes(docked, "Pressable")).toHaveLength(0);
});

test("the page indicator sits between the content and the buttons", () => {
  useThemeKind("ios-glass");
  const tree = draw(FirstRunPage, {
    ...PAGE,
    pager: createElement("Dots", {}),
  });
  const order = everyNode(tree).map((node) => String(node.type));
  expect(order.indexOf("ScrollView")).toBeLessThan(order.indexOf("Dots"));
  expect(order.indexOf("Dots")).toBeLessThan(order.indexOf("SwiftButton"));
});

test("a first-run page draws no fade, glass, shadow or measured offset on any platform", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const tree = draw(FirstRunPage, {
      ...PAGE,
      onBack: noop,
      skip: { label: "Skip", onPress: noop },
      illustration: "art",
      children: "list",
    });
    expect(
      everyNode(tree).some(
        (node) => styleOf(node).experimental_backgroundImage !== undefined,
      ),
    ).toBe(false);
    expect(nodes(tree, "GlassView")).toHaveLength(0);
    expect(
      nodes(tree, "View").some((node) => styleOf(node).position === "absolute"),
    ).toBe(false);
  }
});

test("no first-run primitive draws a shadow, border or elevation, on any platform", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    for (const tree of [
      draw(PillButton, { label: "Link", icon: "add", onPress: noop }),
      draw(IconTile, { icon: "lock", round: true }),
      draw(PageDots, { count: 3, current: 0, onSelect: noop }),
      draw(ProgressBar, { value: 0.5, label: "x" }),
      draw(FirstRunPage, {
        ...PAGE,
        onBack: noop,
        skip: { label: "Skip", onPress: noop },
      }),
    ])
      expect(decorations(tree)).toEqual([]);
  }
});
