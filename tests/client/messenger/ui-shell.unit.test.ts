import { expect, test } from "bun:test";
import {
  createElement,
  decorations,
  draw,
  env,
  everyNode,
  load,
  modifierOf,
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
    backgroundColor: "#F5FAFB",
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
    backgroundColor: "#E3E9EA",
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
  ).toBe("#F5FAFB");
});

const KINDS: ThemeKind[] = ["ios", "ios-dark", "android", "android-dark"];
const CATALOGUE = {
  tab: "family",
  onTab: noop,
  sheetOpen: true,
  onSheet: noop,
  toggled: true,
  onToggle: noop,
  popover: createElement("View", { testID: "popover-demo" }),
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
    expect(nodes(tree, "Switch")).toHaveLength(1);
    // The Popover primitive has its place on the page.
    expect(text(tree)).toContain("Popover");
    expect(
      nodes(tree, "View").some((node) => node.props.testID === "popover-demo"),
    ).toBe(true);
    expect(nodes(tree, "GlassView").length > 0).toBe(kind.startsWith("ios"));
    expect(decorations(tree)).toEqual([]);
  }
});

test("no screen of the catalogue sets a shadow, so none of the primitives did", () => {
  useThemeKind("ios-glass");
  env.window.fontScale = 1;
  expect(decorations(draw(Catalogue, CATALOGUE))).toEqual([]);
});
