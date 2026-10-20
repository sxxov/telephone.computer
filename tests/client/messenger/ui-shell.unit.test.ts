import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { ICONS } from "../../../packages/client/messenger/src/ui/icons";
import {
  createElement,
  decorations,
  draw,
  env,
  everyNode,
  load,
  modifierOf,
  mount,
  nodes,
  pressable,
  styleOf,
  text,
  touchHeight,
  useThemeKind,
  type Node,
  type ThemeKind,
} from "./ui.support";

const ShellStack = await load("shell/ShellStack.tsx", "ShellStack");
const useBar = (await load(
  "shell/ShellStack.tsx",
  "useBar",
)) as unknown as () => Record<"standard" | "largeTitle", object>;
const useBarButton = (await load(
  "shell/BarButton.tsx",
  "useBarButton",
)) as unknown as (item: object) => unknown;
const useBarTextButton = (await load(
  "shell/BarButton.tsx",
  "useBarTextButton",
)) as unknown as (item: object) => unknown;
const BottomAction = await load("components/BottomAction.tsx", "BottomAction");
const Catalogue = await load("catalogue/Catalogue.tsx", "Catalogue");

const noop = () => undefined;
test("the bottom action floats on iOS: a stacked glass capsule above the primary glass button, with nothing around them", () => {
  useThemeKind("ios-glass");
  const tree = draw(BottomAction, {
    primary: { label: "Continue", onPress: noop },
    secondary: { label: "Skip", onPress: noop },
  });
  const buttons = nodes(tree, "Pressable");
  expect(buttons.map((node) => node.props.accessibilityLabel)).toEqual([
    "Skip",
    "Continue",
  ]);
  const stack = nodes(tree, "View").find(
    (node) =>
      styleOf(node).position === "absolute" && styleOf(node).left === 16,
  );
  expect(styleOf(stack!)).toMatchObject({ bottom: 34 + 8, right: 16, gap: 8 });
  // Only the stack: no fade or bar behind it, the content runs under it (ui.md 1.7).
  expect(nodes(tree, "View")).toHaveLength(1);
  // The stacked capsule is the system glass button and the primary the prominent one.
  expect(
    nodes(tree, "SwiftButton").map(
      (button) => modifierOf(button, "buttonStyle").style,
    ),
  ).toEqual(["glass", "glassProminent"]);
  // The two are neighbouring glass, so they are drawn in one host inside one glass container.
  expect(nodes(tree, "SwiftHost")).toHaveLength(1);
  const [container] = nodes(tree, "GlassEffectContainer");
  expect(nodes(container, "SwiftButton")).toHaveLength(2);
  // With a text secondary only the primary is glass: no container, each button its own host.
  const quiet = draw(BottomAction, {
    primary: { label: "Continue", onPress: noop },
    secondary: { label: "Restore", onPress: noop, variant: "text" },
  });
  expect(nodes(quiet, "GlassEffectContainer")).toHaveLength(0);
  expect(nodes(quiet, "SwiftHost")).toHaveLength(2);
  expect(decorations(tree)).toEqual([]);
});

test("the bottom action on Android is the page colour with no band, the medium button 16 dp in, a text button stacked above it", () => {
  useThemeKind("android");
  const tree = draw(BottomAction, {
    primary: { label: "Continue", onPress: noop },
    secondary: { label: "Skip", onPress: noop },
  });
  const [bar] = nodes(tree, "View");
  // One rule (ui.md 1.10): 16 + 56 + 16 dp over the navigation bar (34), and the text button's 48 + 8.
  expect(styleOf(bar!)).toMatchObject({
    minHeight: 88 + 34 + 48 + 8,
    paddingTop: 16,
    paddingBottom: 34 + 16,
    paddingHorizontal: 16,
    backgroundColor: env.theme.tokens.background,
    bottom: 0,
  });
  expect(nodes(tree, "GlassView")).toHaveLength(0);
  expect(
    nodes(tree, "Pressable").map((node) => node.props.accessibilityLabel),
  ).toEqual(["Skip", "Continue"]);
  const alone = draw(BottomAction, {
    primary: { label: "Continue", onPress: noop },
  });
  expect(nodes(alone, "Pressable")).toHaveLength(1);
});

/** The options every screen of the stack shares, as the stack was given them. */
function stackOptions(kind: ThemeKind) {
  useThemeKind(kind);
  return (
    draw(ShellStack, { children: "screens" }) as {
      props: { screenOptions: Record<string, unknown> };
    }
  ).props.screenOptions;
}

test("the navigation is one stack on the platform's page colour, with no tabs", () => {
  useThemeKind("ios-glass");
  const stack = draw(ShellStack, { children: "screens" }) as {
    type: string;
    props: {
      screenOptions: { contentStyle: { backgroundColor: unknown } };
      children: unknown;
    };
  };
  expect(stack.type).toBe("Stack");
  expect(stack.props.screenOptions.contentStyle.backgroundColor).toBe(
    env.theme.tokens.backgroundList,
  );
  expect(stack.props.children).toBe("screens");
  useThemeKind("android");
  // Android has no plain page: every route sits on the page, under raised groups (§0 R-1).
  expect(
    (draw(ShellStack, { children: null }) as typeof stack).props.screenOptions
      .contentStyle.backgroundColor,
  ).toBe(env.theme.color.surface.screen.base);
});

test("every screen gets the system's back button with its menu, the system's bar items on iOS, and a title in the label colour", () => {
  const ios = stackOptions("ios");
  expect(ios).toMatchObject({
    headerBackButtonMenuEnabled: true,
    headerTitleStyle: { color: env.theme.tokens.foreground },
    headerLargeTitleStyle: { color: env.theme.tokens.foreground },
  });
  // iOS sets no tint: bar buttons and the back chevron are the system's monochrome glass, and the accent stays on controls in the page (C135).
  expect(ios).not.toHaveProperty("headerTintColor");
  expect(stackOptions("ios-dark")).not.toHaveProperty("headerTintColor");
  // iOS draws its own bar material; Android's top app bar is the page colour, in the foreground colour.
  expect(ios.headerStyle).toBeUndefined();
  const android = stackOptions("android");
  expect(android).toMatchObject({
    headerBackButtonMenuEnabled: true,
    headerTintColor: env.theme.tokens.foreground,
    headerStyle: { backgroundColor: env.theme.tokens.backgroundList },
  });
});

test("the navigator's theme follows the appearance, so the system bars are never forced light in dark mode", () => {
  for (const [kind, dark] of [
    ["ios", false],
    ["ios-dark", true],
    ["android", false],
    ["android-dark", true],
  ] as const) {
    env.native.navigationThemes.length = 0;
    stackOptions(kind);
    expect(env.native.navigationThemes).toEqual([{ dark }]);
  }
});

test("the status bar follows the appearance on both platforms, not a fixed style: Android's is set, iOS's follows by itself", () => {
  expect(stackOptions("ios")).not.toHaveProperty("statusBarStyle");
  expect(stackOptions("ios-dark")).not.toHaveProperty("statusBarStyle");
  expect(stackOptions("android").statusBarStyle).toBe("dark");
  expect(stackOptions("android-dark").statusBarStyle).toBe("light");
  // The root layout sets none of its own.
  const layout = readFileSync(
    fileURLToPath(
      new URL(
        "../../../packages/client/messenger/app/_layout.tsx",
        import.meta.url,
      ),
    ),
    "utf8",
  );
  expect(layout).not.toContain("StatusBar");
  expect(layout).not.toContain("dark-content");
});

test("a route whose list scrolls under the bar asks for a transparent bar with the system's scroll edge effect on iOS, and nothing on Android", () => {
  useThemeKind("ios");
  const ios = useBar();
  expect(ios.standard).toEqual({
    headerTransparent: true,
    scrollEdgeEffects: { top: "automatic" },
  });
  // The large title is also asked for, collapsing as the list scrolls.
  expect(ios.largeTitle).toEqual({
    headerTransparent: true,
    headerLargeTitleEnabled: true,
    headerLargeTitleShadowVisible: false,
    scrollEdgeEffects: { top: "automatic" },
  });
  // Android's top app bar takes its own row above the content.
  useThemeKind("android");
  const android = useBar();
  expect(android.standard).toEqual({});
  expect(android.largeTitle).toEqual({});
});

/** What the root layout declares for one route: the text of its `Stack.Screen`. */
function routeOf(name: string): string {
  const layout = readFileSync(
    fileURLToPath(
      new URL(
        "../../../packages/client/messenger/app/_layout.tsx",
        import.meta.url,
      ),
    ),
    "utf8",
  );
  const start = layout.indexOf(`name="${name}"`);
  expect(start).toBeGreaterThan(-1);
  return layout.slice(start, layout.indexOf("/>", start));
}

test("Chats, the conversation and Update declare the native bar, and the routes not yet converted still draw their own header", () => {
  // Chats: its title and the large title that collapses; the bar items are the screen's, with labels and symbols.
  expect(routeOf("chats/index")).toMatch(
    /title: "Chats", \.\.\.bar\.largeTitle/,
  );
  expect(routeOf("chats/index")).not.toContain("headerShown");
  // The conversation: its title until the chat is known, and a transparent bar over the timeline.
  expect(routeOf("chats/[chatKey]")).toMatch(
    /title: "Chat", \.\.\.bar\.standard/,
  );
  expect(routeOf("chats/[chatKey]")).not.toContain("headerShown");
  // Update: the bar's title is the only one.
  expect(routeOf("update")).toContain('title: "Update"');
  expect(routeOf("update")).not.toContain("headerShown");
  // The Space routes (NU-11): the new Space flow is a stack of its own that hides the outer bar and draws
  // its steps' bars; the Space screen and a Space invite link use the native bar with the title the route gives.
  expect(routeOf("groups/new")).toContain("flowPresentation(platform)");
  for (const name of ["groups/[id]", "join/[token]"])
    expect(routeOf(name)).not.toContain("headerShown");
  expect(routeOf("join/[token]")).toContain('title: "Join a Space"');
  expect(routeOf("groups/[id]")).toContain('title: "Space"');
  // Settings (NU-09): a native list below the bar, with the large title that collapses, and a sheet to sign in.
  expect(routeOf("settings/index")).toMatch(
    /title: "Settings", \.\.\.bar\.largeTitle/,
  );
  expect(routeOf("settings/index")).not.toContain("headerShown");
  expect(routeOf("settings/sign-in")).toContain("SIGN_IN_SHEET");
  // Chat settings (NU-10) are a native form below the bar, with the title the route gives.
  expect(routeOf("chat-settings/[chatKey]")).toContain(
    'title: "Chat Settings"',
  );
  expect(routeOf("chat-settings/[chatKey]")).not.toContain("headerShown");
  // The first run and linking declare their bars in a stack of their own.
  expect(routeOf("onboarding")).toContain("headerShown: false");
});

test("a bar button is a toolbar button with its SF Symbol on iOS, labelled for a screen reader", () => {
  useThemeKind("ios");
  const presses: string[] = [];
  const button = draw(
    (() =>
      useBarButton({
        label: "Compose",
        icon: "compose",
        onPress: () => presses.push("compose"),
      })) as never,
    {},
  ) as Node;
  expect(button.type).toBe("Stack.Toolbar.Button");
  expect(button.props).toMatchObject({
    icon: ICONS.compose.ios,
    accessibilityLabel: "Compose",
  });
  (button.props.onPress as () => void)();
  expect(presses).toEqual(["compose"]);
});

test("on Android a bar button is its Material Symbol drawn to an image, and is left out until that image is drawn", async () => {
  useThemeKind("android");
  env.system.os = "android";
  env.native.drawn.length = 0;
  try {
    const probe = () =>
      useBarButton({ label: "Sort", icon: "sort", onPress: () => undefined });
    const shown = mount(probe as never, {});
    // Drawing a symbol takes a moment: the bar has no button for it yet.
    expect(shown.tree).toBeNull();
    shown.flush();
    await new Promise<void>((done) => setTimeout(done, 0));
    shown.flush();
    expect((shown.tree as Node).props).toMatchObject({
      accessibilityLabel: "Sort",
      icon: { uri: expect.stringContaining(ICONS.sort.android) },
    });
    shown.unmount();
  } finally {
    env.system.os = "ios";
  }
});

test("a word as a bar button is the system's text bar button on iOS and an M3 text button in Android's top app bar, which the router's icon-only toolbar button would leave out", () => {
  const presses: string[] = [];
  const word = () =>
    useBarTextButton({
      label: "Skip",
      onPress: () => presses.push("skip"),
    });
  useThemeKind("ios");
  const ios = draw(word as never, {}) as Node;
  expect(ios.type).toBe("Stack.Toolbar.Button");
  expect(ios.props).toMatchObject({
    accessibilityLabel: "Skip",
    disabled: false,
    children: "Skip",
  });
  (ios.props.onPress as () => void)();
  useThemeKind("android");
  const android = draw(word as never, {}) as Node;
  expect(android.type).toBe("TextButton");
  expect(text(android)).toBe("Skip");
  expect(android.props.enabled).toBe(true);
  expect(android.props.colors).toMatchObject({
    containerColor: "transparent",
    contentColor: env.theme.tokens.primary,
  });
  (android.props.onClick as () => void)();
  expect(presses).toEqual(["skip", "skip"]);
  const off = draw(
    (() =>
      useBarTextButton({
        label: "Done",
        onPress: noop,
        disabled: true,
      })) as never,
    {},
  ) as Node;
  expect(off.props.enabled).toBe(false);
});

const KINDS: ThemeKind[] = ["ios", "ios-dark", "android", "android-dark"];
const CATALOGUE = {
  tab: "family",
  onTab: noop,
  toggled: true,
  onToggle: noop,
};

test("the catalogue draws every primitive on each platform, and every control in it is labelled, a button or tab, and reachable", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const tree = draw(Catalogue, CATALOGUE);
    const controls = nodes(tree, "Pressable");
    expect(controls.length).toBeGreaterThan(15);
    for (const control of controls) {
      expect(["button", "tab", "checkbox", "radio"]).toContain(
        control.props.accessibilityRole as string,
      );
      expect(String(control.props.accessibilityLabel).length).toBeGreaterThan(
        0,
      );
      const style = styleOf(control);
      if (style.height !== undefined || style.minHeight !== undefined)
        expect(touchHeight(control)).toBeGreaterThanOrEqual(env.theme.size.hit);
    }
    // Both platforms show the same screens' primitives: tabs, rows, action.
    const labels = controls.map((control) => control.props.accessibilityLabel);
    expect(labels).toContain("New Space");
    expect(labels).toContain("Continue");
    expect(nodes(tree, "ScrollView").length).toBeGreaterThanOrEqual(1);
    // The switch is SwiftUI's on iOS and Compose's on Android.
    expect(
      nodes(tree, kind.startsWith("ios") ? "Switch" : "ComposeSwitch"),
    ).toHaveLength(1);
    // The hand-drawn popover is gone: the system's own is drawn where a screen needs one.
    expect(text(tree)).not.toContain("Popover");
    expect(nodes(tree, "GlassView").length > 0).toBe(kind.startsWith("ios"));
    expect(decorations(tree)).toEqual([]);
  }
});

test("no screen of the catalogue sets a shadow, so none of the primitives did", () => {
  useThemeKind("ios-glass");
  env.window.fontScale = 1;
  expect(decorations(draw(Catalogue, CATALOGUE))).toEqual([]);
});
