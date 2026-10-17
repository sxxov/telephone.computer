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

const ScreenHeader = await load("shell/ScreenHeader.tsx", "ScreenHeader");
const useHeaderInset = (await load(
  "shell/ScreenHeader.tsx",
  "useHeaderInset",
)) as unknown as (extra?: number) => number;
const ShellStack = await load("shell/ShellStack.tsx", "ShellStack");
const useBar = (await load(
  "shell/ShellStack.tsx",
  "useBar",
)) as unknown as () => Record<"standard" | "largeTitle", object>;
const useBarButton = (await load(
  "shell/BarButton.tsx",
  "useBarButton",
)) as unknown as (item: object) => unknown;
const BottomAction = await load("components/BottomAction.tsx", "BottomAction");
const Catalogue = await load("catalogue/Catalogue.tsx", "Catalogue");

const noop = () => undefined;
const header = {
  title: "Plans",
  leading: { label: "Back", icon: "back", onPress: noop },
  trailing: [
    { label: "Compose", icon: "compose", onPress: noop },
    { label: "Search", icon: "search", onPress: noop },
  ],
};

test("on iOS the header floats: glass controls 4 pt below the status bar over a fade, a centred glass title", () => {
  useThemeKind("ios-glass");
  const tree = draw(ScreenHeader, header);
  // The three controls are the system glass circles; the centred title's capsule is the one glass view.
  expect(nodes(tree, "GlassView")).toHaveLength(1);
  const [back, compose, search] = ["Back", "Compose", "Search"].map(
    (label) => pressable(tree, label).props.native as Node,
  );
  for (const control of [back, compose, search]) {
    expect(modifierOf(control!, "buttonStyle").style).toBe("glass");
    expect(modifierOf(control!, "buttonBorderShape").shape).toBe("circle");
  }
  const bar = nodes(tree, "View").find(
    (node) =>
      styleOf(node).flexDirection === "row" &&
      styleOf(node).position === "absolute",
  );
  expect(styleOf(bar!)).toMatchObject({ top: 58, left: 16, right: 16 });
  const fade = nodes(tree, "View").find((node) =>
    String(styleOf(node).experimental_backgroundImage).startsWith(
      "linear-gradient",
    ),
  );
  expect(styleOf(fade!)).toMatchObject({ top: 0, height: 54 + 58 });
  expect(text(tree)).toContain("Plans");
  const [title] = nodes(tree, "Text");
  expect(title?.props.accessibilityRole).toBe("header");
  expect(decorations(tree)).toEqual([]);
});

test("a long title stops short of the controls on both sides, and the caller's casing is kept", () => {
  useThemeKind("ios-glass");
  const tree = draw(ScreenHeader, {
    ...header,
    title: "Choose Chats For Your New Space",
  });
  const centre = nodes(tree, "View").find(
    (node) =>
      styleOf(node).alignItems === "center" && styleOf(node).left !== undefined,
  );
  // Two trailing controls: 16 + 44 + 8 + 44 + 8 on each side.
  expect(styleOf(centre!)).toMatchObject({ left: 120, right: 120 });
  expect(text(tree)).toContain("Choose Chats For Your New Space");
});

test("a header can hold the iMessage-style centre in place of a title", () => {
  useThemeKind("ios-glass");
  const tree = draw(ScreenHeader, {
    center: { type: "View", props: { testID: "title-chip" } },
    leading: header.leading,
  });
  expect(
    everyNode(tree).some((node) => node.props.testID === "title-chip"),
  ).toBe(true);
  expect(nodes(tree, "Text")).toHaveLength(0);
});

test("on Android the header is a flat Material top app bar in the page's row, with the title after the navigation icon", () => {
  useThemeKind("android");
  const tree = draw(ScreenHeader, header);
  expect(nodes(tree, "GlassView")).toHaveLength(0);
  const [bar] = nodes(tree, "View");
  expect(styleOf(bar!)).toMatchObject({
    height: 54 + 64,
    paddingTop: 54,
    backgroundColor: "#FAFAFA",
  });
  expect(styleOf(bar!).position).toBeUndefined();
  // Each control is an icon button in a 48 dp touch area; the navigation icon is bare, an action is a tonal circle.
  for (const host of nodes(tree, "ComposeHost"))
    expect(host.props.size ?? host.props.style).toContainEqual({
      width: 48,
      height: 48,
    });
  expect(nodes(tree, "IconButton")).toHaveLength(1);
  expect(nodes(tree, "FilledTonalIconButton")).toHaveLength(2);
  expect(styleOf(nodes(tree, "Text")[0]!).fontSize).toBe(22);
});

test("content starts below the floating header on iOS and at the top on Android", () => {
  useThemeKind("ios-glass");
  expect(useHeaderInset()).toBe(54 + 56);
  useThemeKind("android");
  expect(useHeaderInset()).toBe(0);
});

test("a taller centre pushes the content, and the fade under the controls, lower on iOS only", () => {
  useThemeKind("ios-glass");
  // The conversation's avatar above its capsule: 24 pt taller than the buttons.
  expect(useHeaderInset(24)).toBe(54 + 56 + 24);
  const tree = draw(ScreenHeader, { ...header, fade: 82 });
  const fade = nodes(tree, "View").find((node) =>
    String(styleOf(node).experimental_backgroundImage).startsWith(
      "linear-gradient",
    ),
  );
  expect(styleOf(fade!)).toMatchObject({ top: 0, height: 54 + 82 });
  useThemeKind("android");
  expect(useHeaderInset(24)).toBe(0);
});

test("the bottom action floats on iOS: a stacked glass capsule above the primary glass button, content fading under it", () => {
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
  const fade = nodes(tree, "View").find((node) =>
    String(styleOf(node).experimental_backgroundImage).startsWith(
      "linear-gradient",
    ),
  );
  // The fade also covers the stacked capsule: its 52 pt and the 8 pt gap.
  expect(styleOf(fade!)).toMatchObject({
    bottom: 0,
    height: 90 + 34 + 52 + 8,
  });
  // The stacked capsule is the system glass button and the primary the prominent one.
  expect(
    nodes(tree, "SwiftButton").map(
      (button) => modifierOf(button, "buttonStyle").style,
    ),
  ).toEqual(["glass", "glassProminent"]);
  expect(decorations(tree)).toEqual([]);
});

test("the bottom action is a flat 80 pt Material bar on Android, with a text button beside the filled one", () => {
  useThemeKind("android");
  const tree = draw(BottomAction, {
    primary: { label: "Continue", onPress: noop },
    secondary: { label: "Skip", onPress: noop },
  });
  const [bar] = nodes(tree, "View");
  expect(styleOf(bar!)).toMatchObject({
    height: 80 + 34,
    backgroundColor: "#E8E8E8",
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
    env.theme.colors.pageList,
  );
  expect(stack.props.children).toBe("screens");
  useThemeKind("android");
  expect(
    (draw(ShellStack, { children: null }) as typeof stack).props.screenOptions
      .contentStyle.backgroundColor,
  ).toBe("#FAFAFA");
});

test("every screen gets the system's back button with its menu, the system's bar items on iOS, and a title in the label colour", () => {
  const ios = stackOptions("ios");
  expect(ios).toMatchObject({
    headerBackButtonMenuEnabled: true,
    headerTitleStyle: { color: env.theme.colors.label },
    headerLargeTitleStyle: { color: env.theme.colors.label },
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
    headerStyle: { backgroundColor: env.theme.colors.pageList },
  });
});

test("the status bar follows the appearance on both platforms, not a fixed style", () => {
  expect(stackOptions("ios").statusBarStyle).toBe("dark");
  expect(stackOptions("ios-dark").statusBarStyle).toBe("light");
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
  // The rest keep their `ScreenHeader` until their own cards.
  for (const name of ["onboarding"])
    expect(routeOf(name)).toContain("headerShown: false");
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

const KINDS: ThemeKind[] = ["ios", "ios-dark", "android", "android-dark"];
const CATALOGUE = {
  tab: "family",
  onTab: noop,
  sheetOpen: true,
  onSheet: noop,
  toggled: true,
  onToggle: noop,
  onBack: noop,
};

test("the catalogue draws every primitive on each platform, and every control in it is labelled, a button or tab, and reachable", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const tree = draw(Catalogue, CATALOGUE);
    const controls = nodes(tree, "Pressable");
    expect(controls.length).toBeGreaterThan(15);
    for (const control of controls) {
      expect(["button", "tab"]).toContain(
        control.props.accessibilityRole as string,
      );
      expect(String(control.props.accessibilityLabel).length).toBeGreaterThan(
        0,
      );
      const style = styleOf(control);
      if (style.height !== undefined || style.minHeight !== undefined)
        expect(touchHeight(control)).toBeGreaterThanOrEqual(env.theme.size.hit);
    }
    // Both platforms show the same screens' primitives: tabs, rows, sheet, action.
    const labels = controls.map((control) => control.props.accessibilityLabel);
    expect(labels).toContain("New Space");
    expect(labels).toContain("Close Reply suggestions");
    expect(labels).toContain("Continue");
    expect(nodes(tree, "ScrollView").length).toBeGreaterThanOrEqual(3);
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
