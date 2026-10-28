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
  useThemeKind,
  type Node,
  type ThemeKind,
} from "./ui.support";

const ShellStack = await load("shell/ShellStack.tsx", "ShellStack");
const useBar = (await load(
  "shell/ShellStack.tsx",
  "useBar",
)) as unknown as () => Record<"standard" | "largeTitle", object>;

const noop = () => undefined;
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
    env.theme.color.surface.plain,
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
    headerTitleStyle: { color: env.theme.color.text.primary },
    headerLargeTitleStyle: { color: env.theme.color.text.primary },
  });
  // iOS sets no tint: bar buttons and the back chevron are the system's monochrome glass, and the accent stays on controls in the page (C135).
  expect(ios).not.toHaveProperty("headerTintColor");
  expect(stackOptions("ios-dark")).not.toHaveProperty("headerTintColor");
  // iOS draws its own bar material; Android's top app bar is the page colour, in the foreground colour.
  expect(ios.headerStyle).toBeUndefined();
  const android = stackOptions("android");
  expect(android).toMatchObject({
    headerBackButtonMenuEnabled: true,
    headerTintColor: env.theme.color.text.primary,
    headerStyle: { backgroundColor: env.theme.color.surface.plain },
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
    scrollEdgeEffects: { top: "soft" },
  });
  // The large title is also asked for, collapsing as the list scrolls, with the chevron alone for back (§0 R-8).
  expect(ios.largeTitle).toEqual({
    headerTransparent: true,
    headerLargeTitleEnabled: true,
    headerLargeTitleShadowVisible: false,
    scrollEdgeEffects: { top: "soft" },
    headerBackButtonDisplayMode: "minimal",
  });
  // Android's top app bar takes its own row above the content.
  useThemeKind("android");
  const android = useBar();
  expect(android.standard).toEqual({});
  expect(android.largeTitle).toEqual({});
});

/** The root layout's source. */
function layoutText(): string {
  return readFileSync(
    fileURLToPath(
      new URL(
        "../../../packages/client/messenger/app/_layout.tsx",
        import.meta.url,
      ),
    ),
    "utf8",
  );
}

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
  expect(routeOf("chats/index")).toContain("chatsOptions(bar)");
  expect(layoutText()).toMatch(
    /title: "Chats",\s+\.\.\.\(bar\.largeTitle as BarOptions\)/,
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
  expect(routeOf("groups/new")).toContain("flowPresentation(PLATFORM)");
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
  // The first run and linking are pages of this stack, declared with the flow's bar: no route of their own to open
  // them inside (a nested stack was laid out under the bar a link's source screen was showing, UL-66's finding).
  const layout = readFileSync(
    fileURLToPath(
      new URL(
        "../../../packages/client/messenger/app/_layout.tsx",
        import.meta.url,
      ),
    ),
    "utf8",
  );
  expect(layout).toContain('prefix: "onboarding"');
  expect(layout).toContain("routes: FIRST_RUN_ROUTES");
  expect(layout).not.toContain('<Stack.Screen name="onboarding"');
});
