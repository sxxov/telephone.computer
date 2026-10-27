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
const { STANDALONE_WEIGHT, symbolWeight, viewWeight } =
  await import("../../../packages/client/messenger/src/ui/primitives/iconSize");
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

test("iOS: the filled destructive button's label is the ink of the destructive red, in both appearances (AD3-4)", async () => {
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
});

test("iOS: at the large text sizes a compact button keeps the width of its words, in a row or beside another, and a long label wraps within the page's content (AD0-105, AD1-16)", async () => {
  const props = { label: "A long label", onPress: noop };
  const compact = await drawOn("ios", Button, props);
  expect(nodes(compact, "SwiftHost")[0]?.props.matchContents).toBe(true);
  useThemeKind("ios");
  env.window.fontScale = env.theme.layout.largeTextFrom;
  for (const size of ["small", "medium"] as const) {
    const large = await drawOn("ios", Button, { ...props, size });
    // The host takes its width from the words: a layout with no width to give (a row, a centred child) never collapses it.
    expect(nodes(large, "SwiftHost")[0]?.props.matchContents).toBe(true);
    // A short label has no room set: the capsule hugs it.
    expect(
      modifiersOf(nodes(large, "SwiftText")[0]!).map((m) => m.$type),
    ).not.toContain("frame");
    // A label longer than the page's content wraps at its words, in the page's content width, never at a neighbour's.
    const long = await drawOn("ios", Button, {
      ...props,
      size,
      label:
        "A label that is far longer than a page of this width can hold on one line",
    });
    const bound =
      env.window.width - 2 * (env.theme.layout.screenMargins.list as number);
    expect(
      modifierOf(nodes(long, "SwiftText")[0]!, "frame").width,
    ).toBeLessThan(bound);
  }
  // The bottom action spans its layout and its words wrap.
  const bottom = await drawOn("ios", Button, { ...props, size: "large" });
  expect(nodes(bottom, "SwiftHost")[0]?.props.matchContents).toEqual({
    vertical: true,
  });
  expect(modifierOf(nodes(bottom, "HStack")[0]!, "frame").maxWidth).toBe(
    Infinity,
  );
});

test("iOS: a symbol is one weight step heavier than the words beside it at every weight, a standalone one takes the one standalone weight, and `Icon` asks the symbol view for the step above the SwiftUI weight so both draw one stroke (AD0-9, AD2-4, AD3-1)", () => {
  useThemeKind("ios");
  // The mapping the SwiftUI views set (`symbolFont`, `standaloneFont`): one step above the words.
  expect(
    (["regular", "medium", "semibold", "bold"] as const).map(symbolWeight),
  ).toEqual(["medium", "semibold", "bold", "heavy"]);
  expect(STANDALONE_WEIGHT).toBe("medium");
  // `Icon` draws through expo-symbols' view, whose strokes are one step lighter: the step above each of those.
  const weightOf = (props: r<Record<string, unknown>>) =>
    nodes(draw(Icon, { name: "people", ...props }), "SymbolView")[0]?.props
      .weight;
  // A mark in front of regular words takes one step more: the outline's stroke at the words' weight is thinner than their stems (AD3-1).
  expect(weightOf({ size: "body" })).toBe(
    viewWeight(viewWeight(symbolWeight("regular"))),
  );
  expect(weightOf({ size: "supporting" })).toBe(weightOf({ size: "body" }));
  expect(weightOf({ size: "smallButton" })).toBe(
    viewWeight(symbolWeight("semibold")),
  );
  // The magnifier of a search field is the system field's: regular in SwiftUI's terms, a step lighter than a standalone symbol (AD4-4).
  expect(weightOf({ size: "field" })).toBe(viewWeight("regular"));
  expect(weightOf({ size: "field" })).not.toBe(viewWeight(STANDALONE_WEIGHT));
  // Standalone: an icon button's glyph, a row's glyph and a chevron at a row's end are one weight.
  for (const size of ["iconButton", "iconButtonSmall", "row", "hero"] as const)
    expect(weightOf({ size })).toBe(viewWeight(STANDALONE_WEIGHT));
  // Beside a name in the strong weight (a plan's glyph beside its semibold name) it takes the step above.
  expect(weightOf({ size: "row", strong: true })).toBe(
    viewWeight(symbolWeight("semibold")),
  );
  expect(weightOf({ size: "row", strong: true })).not.toBe(
    weightOf({ size: "row" }),
  );
  // A glyph that fills a box of its own keeps the symbol's own weight.
  expect(weightOf({ size: { fits: 20 } })).toBeUndefined();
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

test("iOS: a glyph in a button or a pill is one weight step heavier than its semibold label; the glyph of an icon button is the standalone weight (AD0-9, AD2-4)", async () => {
  for (const kind of IOS) {
    const withIcon = await drawOn(kind, Button, {
      label: "Link",
      icon: "add",
      onPress: noop,
    });
    expect(modifierOf(nodes(withIcon, "SwiftImage")[0]!, "font").weight).toBe(
      "bold",
    );
    expect(modifierOf(nodes(withIcon, "SwiftText")[0]!, "font").weight).toBe(
      "semibold",
    );
    // An icon button's glyph is on its own, the standalone weight `Icon` draws (AD2-4).
    const alone = await drawOn(kind, IconButton, {
      icon: "send",
      accessibilityLabel: "Send",
      onPress: noop,
    });
    expect(modifierOf(nodes(alone, "SwiftImage")[0]!, "font").weight).toBe(
      "medium",
    );
  }
});

test("Android: the send button draws the module's own filled paper plane, every other glyph the drawn symbol (AD0-31)", async () => {
  await warmRoles(["send", "add"], env.theme.color.text.primary);
  const send = await drawOn("android", IconButton, {
    icon: "send",
    accessibilityLabel: "Send",
    emphasis: "primary",
    onPress: noop,
  });
  expect(nodes(send, "IconButtonView")[0]?.props.icon).toBe("builtin:send");
  const add = await drawOn("android", IconButton, {
    icon: "add",
    accessibilityLabel: "Add",
    onPress: noop,
  });
  expect(nodes(add, "IconButtonView")[0]?.props.icon).not.toBe("builtin:send");
});
