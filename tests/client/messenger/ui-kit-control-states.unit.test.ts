import { afterEach, expect, test } from "bun:test";
import {
  draw,
  env,
  load,
  modifierOf,
  modifiersOf,
  nodes,
  useThemeKind,
  type Component,
  type Node,
  type ThemeKind,
} from "./ui.support";
import { warmRoles } from "./ui-glyph.support";

// The control rules of the art director's round 0 (C142, AD-B): one disabled
// look at every emphasis, one label weight, the destructive label, labels
// that wrap at large text, symbol weight beside words, the quiet tertiary
// glyph and the accent prominent bar button. The tests pin the rules, not a
// look.

const Button = await load("controls/index.ts", "Button");
const IconButton = await load("controls/index.ts", "IconButton");
const useBarActions = await load("controls/index.ts", "useBarActions");
const Icon = await load("primitives/Icon.tsx", "Icon");
const noop = () => undefined;
const IOS: ThemeKind[] = ["ios", "ios-dark"];
const ANDROID: ThemeKind[] = ["android", "android-dark"];

afterEach(() => {
  env.window.fontScale = 1;
  env.system.os = "ios";
});

async function drawOn(
  kind: ThemeKind,
  component: Component,
  props: r<Record<string, unknown>>,
): Promise<unknown> {
  useThemeKind(kind);
  env.system.os = kind.startsWith("android") ? "android" : "ios";
  if (env.system.os === "android")
    await warmRoles(["send", "add", "close"], env.theme.color.text.primary);
  const tree = draw(component, props);
  env.system.os = "ios";
  return tree;
}

/** The system button of a SwiftUI tree: the one with a button style. */
function swiftButton(tree: unknown): Node {
  const found = nodes(tree, "SwiftButton").find((node: r<Node>) =>
    modifiersOf(node).some((modifier) => modifier.$type === "buttonStyle"),
  );
  if (found === undefined) throw new Error("No system button");
  return found;
}

/** The fills a node draws, in modifier order (each later one behind the one before). */
const backgrounds = (node: r<Node> | undefined, key: "style" | "color") =>
  modifiersOf(node!)
    .filter((m) => m.$type === "background")
    .map((m) => m[key]);

test("a disabled button is one look at every emphasis: the disabled fill over its surface's colour, never the system's dimmed glass (AD0-10, AD0-104, AD0-112)", async () => {
  for (const emphasis of ["primary", "secondary"] as const) {
    for (const kind of IOS) {
      const tree = await drawOn(kind, Button, {
        label: "Continue",
        emphasis,
        disabled: true,
        onPress: noop,
      });
      const button = swiftButton(tree);
      expect(modifierOf(button, "buttonStyle").style).toBe("plain");
      expect(modifierOf(button, "disabled").disabled).toBe(true);
      expect(modifiersOf(button).some((m) => m.$type === "tint")).toBe(false);
      const { state, surface, text } = env.theme.color;
      // The fill is on the button itself, not in its label: the system dims a disabled button's label, which made a fill inside it see-through (AD0-104).
      expect(backgrounds(nodes(tree, "HStack")[0], "style")).toEqual([]);
      expect(backgrounds(button, "style")).toEqual([
        state.disabledFill,
        surface.screen.base,
      ]);
      expect(
        modifierOf(nodes(tree, "SwiftText")[0]!, "foregroundStyle").style,
      ).toBe(text.disabled);
    }
    for (const kind of ANDROID) {
      const tree = await drawOn(kind, Button, {
        label: "Continue",
        emphasis,
        size: "large",
        disabled: true,
        onPress: noop,
      });
      // The control draws the disabled look itself: the disabled fill and label, whatever the emphasis, with no capsule behind it.
      const [view] = nodes(tree, "ButtonView");
      expect(view?.props).toMatchObject({
        variant: emphasis === "primary" ? "filled" : "tonal",
        disabled: true,
        disabledContainerColor: env.theme.color.state.disabledFill,
        disabledContentColor: env.theme.color.text.disabled,
      });
      // Only the host's own box: no capsule behind the button.
      expect(nodes(tree, "Box")).toHaveLength(1);
    }
  }
  // An enabled button carries the same disabled colours for the moment it is disabled, and draws no capsule either.
  const enabled = await drawOn("android", Button, {
    label: "Continue",
    onPress: noop,
  });
  expect(nodes(enabled, "Box")).toHaveLength(1);
});

test("iOS: every button label is the button style, semibold, so a tertiary is drawn as the secondary (AD0-11)", async () => {
  for (const emphasis of ["primary", "secondary", "tertiary"] as const) {
    const tree = await drawOn("ios", Button, {
      label: "Restore purchase",
      emphasis,
      onPress: noop,
    });
    expect(modifierOf(nodes(tree, "SwiftText")[0]!, "font").weight).toBe(
      "semibold",
    );
  }
});

test("iOS: the filled destructive button's label is white in both appearances (AD0-4)", async () => {
  for (const kind of IOS) {
    const tree = await drawOn(kind, Button, {
      label: "Delete",
      emphasis: "primary",
      tone: "destructive",
      onPress: noop,
    });
    expect(
      modifierOf(nodes(tree, "SwiftText")[0]!, "foregroundStyle").style,
    ).toBe(env.theme.color.text.onDestructive);
  }
  useThemeKind("ios-dark");
  expect(env.theme.color.text.onDestructive).not.toBe(
    env.theme.color.text.onAccent,
  );
});

test("iOS: from the large text sizes a button spans its layout and its words wrap, so a long label never runs off (AD0-105)", async () => {
  const props = { label: "A long label", onPress: noop };
  const compact = await drawOn("ios", Button, props);
  expect(nodes(compact, "SwiftHost")[0]?.props.matchContents).toBe(true);
  useThemeKind("ios");
  env.window.fontScale = env.theme.layout.largeTextFrom;
  const large = await drawOn("ios", Button, props);
  expect(nodes(large, "SwiftHost")[0]?.props.matchContents).toEqual({
    vertical: true,
  });
  expect(modifierOf(nodes(large, "HStack")[0]!, "frame").maxWidth).toBe(
    Infinity,
  );
});

test("iOS: a symbol beside words takes their weight; a standalone one keeps its own (AD0-9)", () => {
  useThemeKind("ios");
  const beside = draw(Icon, { name: "people", size: "smallButton" });
  expect(nodes(beside, "SymbolView")[0]?.props.weight).toBe("semibold");
  const body = draw(Icon, { name: "people", size: "body" });
  expect(nodes(body, "SymbolView")[0]?.props.weight).toBe("regular");
  const alone = draw(Icon, { name: "people", size: "row" });
  expect(nodes(alone, "SymbolView")[0]?.props.weight).toBeUndefined();
  useThemeKind("android");
  env.system.os = "android";
  const android = draw(Icon, { name: "people", size: "smallButton" });
  expect(nodes(android, "SymbolView")[0]?.props.weight).toBeUndefined();
});

test("iOS: a tertiary icon button's glyph is the secondary grey, never louder than the secondary beside it (AD0-27)", async () => {
  for (const kind of IOS) {
    const tree = await drawOn(kind, IconButton, {
      icon: "clear",
      accessibilityLabel: "Clear text",
      emphasis: "tertiary",
      onPress: noop,
    });
    expect(
      modifierOf(nodes(tree, "SwiftImage")[0]!, "foregroundStyle").style,
    ).toBe(env.theme.color.text.secondary);
  }
});

test("a disabled filled icon button is the disabled circle on both platforms (AD0-10)", async () => {
  const props = {
    icon: "send",
    accessibilityLabel: "Send",
    emphasis: "primary",
    disabled: true,
    onPress: noop,
  };
  const ios = await drawOn("ios", IconButton, props);
  expect(modifierOf(swiftButton(ios), "buttonStyle").style).toBe("plain");
  // The circle is the button's, not its label's, which the system dims (AD0-10).
  expect(backgrounds(nodes(ios, "SwiftImage")[0], "style")).toEqual([]);
  expect(backgrounds(swiftButton(ios), "style")).toEqual([
    env.theme.color.state.disabledFill,
    env.theme.color.surface.screen.base,
  ]);
  const android = await drawOn("android", IconButton, props);
  const [view] = nodes(android, "IconButtonView");
  // Material's icon button draws the disabled fill itself (AD0-112), so there is no disc behind it.
  expect(view?.props).toMatchObject({
    variant: "filled",
    disabled: true,
    disabledContainerColor: env.theme.color.state.disabledFill,
    disabledContentColor: env.theme.color.text.disabled,
  });
  expect(nodes(android, "Box")).toHaveLength(1);
  // A standard (tertiary) one has no container to fill: only its glyph is disabled.
  const standard = await drawOn("android", IconButton, {
    ...props,
    emphasis: "tertiary",
  });
  const [bare] = nodes(standard, "IconButtonView");
  expect(bare?.props.disabledContainerColor).toBeUndefined();
  expect(bare?.props.disabledContentColor).toBe(env.theme.color.text.disabled);
});

test("iOS: the prominent bar button is tinted with the accent and its own ink, never the system blue (AD0-46)", async () => {
  const Bar: Component = (props) => useBarActions(props);
  const tree = await drawOn("ios", Bar, {
    trailing: [{ label: "Done", emphasis: "primary", onPress: noop }],
  });
  const done = nodes(tree, "Stack.Toolbar.Button").find(
    (node: r<Node>) => node.props.children === "Done",
  );
  expect(done?.props).toMatchObject({
    variant: "prominent",
    tintColor: env.theme.color.accent.fill,
    style: { color: env.theme.color.text.onAccent },
  });
});
