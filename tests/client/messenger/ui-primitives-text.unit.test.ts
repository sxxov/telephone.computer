import { afterEach, expect, test } from "bun:test";
import { ICONS } from "../../../packages/client/messenger/src/ui/icons";
import { marks } from "../../../packages/client/messenger/src/ui/theme/marks";
import {
  createElement,
  draw,
  env,
  load,
  modifierOf,
  mount,
  nodes,
  styleOf,
  useThemeKind,
  type Component,
  type Node,
  type ThemeKind,
} from "./ui.support";
import { glyphOf } from "./ui-glyph.support";

// The text and icon primitives' contract (ui-library.md §7.1, §9.4): each
// draws on iOS and on Android through its facade, every visual prop changes
// what is drawn on both, and content in a disabled control takes the one
// disabled colour (DC-30). Type comes from the style's role, icons from the
// size role (R-11), colours from the tone: never a number or a colour a
// caller picked.

const Text = await load("primitives/index.ts", "Text");
const NativeText = await load("primitives/index.ts", "NativeText");
const Icon = await load("primitives/index.ts", "Icon");
const Touchable = await load("primitives/index.ts", "Touchable");
const { useNativeIcon } =
  (await import("../../../packages/client/messenger/src/ui/symbols")) as unknown as {
    useNativeIcon: (
      name: string,
      role: string,
      tone?: string,
    ) => { ios: string; android: unknown; size: number; color: unknown };
  };

const PLATFORMS: readonly ThemeKind[] = ["ios", "android"];

afterEach(() => {
  useThemeKind("ios");
  env.system.os = "ios";
  env.window = { width: 390, height: 800, fontScale: 1 };
});

/** Runs a check on each platform, with that platform's theme. */
function onEach(check: (kind: ThemeKind) => void): void {
  for (const kind of PLATFORMS) {
    useThemeKind(kind);
    env.system.os = kind === "android" ? "android" : "ios";
    check(kind);
  }
}

/** The style of the one text a component draws. */
function textStyleOf(
  component: Component,
  props: r<Record<string, unknown>>,
): Record<string, unknown> {
  const [drawn] = nodes(draw(component, props), "Text");
  if (drawn === undefined) throw new Error("No text drawn");
  return { ...styleOf(drawn), ...drawn.props, style: undefined };
}

/** The same component drawn inside a disabled control. */
const disabled =
  (component: Component): Component =>
  (props: r<Record<string, unknown>>) =>
    createElement(Touchable, {
      onPress: () => undefined,
      disabled: true,
      children: createElement(component, props),
    });

test("Text: prose fills its measure and keeps its last two words together, a heading, a label or centred words break balanced, and a cut-short snippet fills its first line (AD3-3, AD4-8)", () => {
  onEach((kind) => {
    const strategy = (props: r<Record<string, unknown>>) => {
      const drawn = textStyleOf(Text, { children: "A B C", ...props });
      return {
        ios: drawn.lineBreakStrategyIOS,
        android: drawn.textBreakStrategy,
      };
    };
    expect(strategy({ textStyle: "supporting" })).toEqual({
      ios: "standard",
      android: "highQuality",
    });
    expect(strategy({ textStyle: "body" }).android).toBe("highQuality");
    expect(strategy({ textStyle: "caption" }).android).toBe("highQuality");
    expect(strategy({ textStyle: "heading" }).android).toBe("balanced");
    expect(strategy({ textStyle: "button" }).android).toBe("balanced");
    expect(strategy({ textStyle: "body", align: "center" }).android).toBe(
      "balanced",
    );
    expect({
      kind,
      ...strategy({ textStyle: "supporting", lines: 2 }),
    }).toEqual({
      kind,
      ios: "standard",
      android: "simple",
    });
  });
});

test("Text: the last two words of plain prose are tied on both platforms; a snippet, selectable words, a code and styled runs are left alone (AD3-3)", () => {
  const TIED = "\u00a0";
  const words = (props: r<Record<string, unknown>>) =>
    textStyleOf(Text, { textStyle: "supporting", ...props }).children;
  onEach(() => {
    expect(words({ children: "then discarded after use" })).toBe(
      `then discarded after${TIED}use`,
    );
    expect(words({ children: "Done" })).toBe("Done");
    // Already tied by its owner: not tied a third time.
    expect(words({ children: `one two${TIED}three` })).toBe(
      `one two${TIED}three`,
    );
    expect(words({ children: "a snippet of words", lines: 2 })).toBe(
      "a snippet of words",
    );
    expect(words({ children: "words to select", selectable: true })).toBe(
      "words to select",
    );
    expect(words({ children: "A B C", mono: true })).toBe("A B C");
    expect(words({ textStyle: "heading", children: "A heading here" })).toBe(
      "A heading here",
    );
  });
});

test("Text: each style draws its own size, line height and weight, on both platforms", () => {
  onEach((kind) => {
    const body = textStyleOf(Text, { textStyle: "body", children: "A" });
    const caption = textStyleOf(Text, { textStyle: "caption", children: "A" });
    const title = textStyleOf(Text, {
      textStyle: "screenTitle",
      children: "A",
    });
    const roles = env.theme.textStyle;
    expect({ kind, body: body.fontSize }).toEqual({
      kind,
      body: roles.body.rn.fontSize,
    });
    expect({ kind, sizes: [caption.fontSize, title.fontSize] }).toEqual({
      kind,
      sizes: [roles.caption.rn.fontSize, roles.screenTitle.rn.fontSize],
    });
    expect(caption.fontSize).not.toBe(body.fontSize);
    expect(body.lineHeight).toBe(roles.body.rn.lineHeight);
    expect(body.maxFontSizeMultiplier).toBe(
      roles.body.rn.maxFontSizeMultiplier,
    );
  });
});

test("Text: on iOS it grows with Dynamic Type along its style's ramp; Android scales sp by itself", () => {
  onEach((kind) => {
    const body = textStyleOf(Text, { textStyle: "body", children: "A" });
    const title = textStyleOf(Text, {
      textStyle: "screenTitle",
      children: "A",
    });
    if (kind === "ios")
      expect([body.dynamicTypeRamp, title.dynamicTypeRamp]).toEqual([
        "body",
        "largeTitle",
      ]);
    else
      expect([body.dynamicTypeRamp, title.dynamicTypeRamp]).toEqual([
        undefined,
        undefined,
      ]);
  });
});

test("Text: strong is a heavier weight of the same style, never another size", () => {
  onEach((kind) => {
    const plain = textStyleOf(Text, { textStyle: "rowTitle", children: "A" });
    const strong = textStyleOf(Text, {
      textStyle: "rowTitle",
      strong: true,
      children: "A",
    });
    expect({ kind, size: strong.fontSize }).toEqual({
      kind,
      size: plain.fontSize,
    });
    expect(strong.fontWeight).toBe(env.theme.textStyle.rowTitle.strong);
    expect(Number(strong.fontWeight)).toBeGreaterThan(Number(plain.fontWeight));
  });
});

test("Text: every tone draws its own colour role, and a disabled control draws them all in the disabled colour", () => {
  onEach((kind) => {
    const { text, status } = env.theme.color;
    const colourOf = (tone: string, component: Component = Text) =>
      textStyleOf(component, { textStyle: "body", tone, children: "A" }).color;
    expect({
      kind,
      colours: [
        "default",
        "secondary",
        "tertiary",
        "destructive",
        "onAccent",
      ].map((tone) => colourOf(tone)),
    }).toEqual({
      kind,
      colours: [
        text.primary,
        text.secondary,
        text.tertiary,
        status.destructive,
        text.onAccent,
      ],
    });
    for (const tone of ["default", "secondary", "destructive"])
      expect({ kind, tone, colour: colourOf(tone, disabled(Text)) }).toEqual({
        kind,
        tone,
        colour: text.disabled,
      });
  });
});

test("Text: align, lines, selectable, mono, heading and layout each change what is drawn", () => {
  onEach((kind) => {
    const plain = textStyleOf(Text, { textStyle: "body", children: "A" });
    const drawn = textStyleOf(Text, {
      textStyle: "body",
      align: "center",
      lines: 2,
      selectable: true,
      mono: true,
      heading: true,
      layout: { margin: "item" },
      children: "A",
    });
    expect({
      kind,
      align: drawn.textAlign,
      lines: drawn.numberOfLines,
      selectable: drawn.selectable,
      font: drawn.fontFamily,
      role: drawn.accessibilityRole,
      margin: drawn.marginTop,
    }).toEqual({
      kind,
      align: "center",
      lines: 2,
      selectable: true,
      font: env.theme.font.mono,
      role: "header",
      margin: env.theme.layout.item,
    });
    expect([
      plain.textAlign,
      plain.numberOfLines,
      plain.fontFamily,
      plain.accessibilityRole,
    ]).toEqual([undefined, undefined, undefined, undefined]);
    expect(
      textStyleOf(Text, { textStyle: "body", align: "end", children: "A" })
        .textAlign,
    ).toBe("right");
  });
  expect(themeMono()).not.toEqual(otherMono());
});

const themeMono = () => {
  useThemeKind("ios");
  return env.theme.font.mono;
};
const otherMono = () => {
  useThemeKind("android");
  return env.theme.font.mono;
};

/** The SwiftUI or Compose text NativeText draws. */
function nativeTextOf(kind: ThemeKind, props: r<Record<string, unknown>>) {
  const tree = draw(NativeText, props);
  const [drawn] = nodes(tree, kind === "ios" ? "SwiftText" : "ComposeText");
  if (drawn === undefined) throw new Error(`No native text on ${kind}`);
  return drawn;
}

test("NativeText: the style's SwiftUI and Compose fonts, its tone, strong and a line limit, on both platforms", () => {
  onEach((kind) => {
    const plain = nativeTextOf(kind, { textStyle: "body", children: "A" });
    const styled = nativeTextOf(kind, {
      textStyle: "caption",
      tone: "destructive",
      strong: true,
      lines: 1,
      children: "A",
    });
    const { text, status } = env.theme.color;
    if (kind === "ios") {
      expect(modifierOf(plain, "font")).toMatchObject({
        textStyle: "body",
        weight: "regular",
      });
      expect(modifierOf(styled, "font")).toMatchObject({
        textStyle: "footnote",
        weight: "semibold",
      });
      expect(modifierOf(plain, "foregroundStyle").style).toBe(text.primary);
      expect(modifierOf(styled, "foregroundStyle").style).toBe(
        status.destructive,
      );
      expect(modifierOf(styled, "lineLimit").limit).toBe(1);
    } else {
      expect(plain.props.style).toEqual({
        typography: "bodyLarge",
        fontWeight: "400",
        lineBreak: "paragraph",
      });
      expect(styled.props.style).toEqual({
        typography: "bodySmall",
        fontWeight: "500",
        lineBreak: "paragraph",
      });
      expect([plain.props.color, styled.props.color]).toEqual([
        text.primary,
        status.destructive,
      ]);
      expect([plain.props.maxLines, styled.props.maxLines]).toEqual([
        undefined,
        1,
      ]);
    }
  });
});

test("NativeText: inside a disabled control it takes the disabled colour", () => {
  onEach((kind) => {
    const tree = draw(disabled(NativeText), {
      textStyle: "body",
      children: "A",
    });
    const [drawn] = nodes(tree, kind === "ios" ? "SwiftText" : "ComposeText");
    const colour =
      kind === "ios"
        ? modifierOf(drawn as Node, "foregroundStyle").style
        : drawn?.props.color;
    expect({ kind, colour }).toEqual({
      kind,
      colour: env.theme.color.text.disabled,
    });
  });
});

/** The square an icon takes and the symbol drawn in it. */
function iconOf(props: r<Record<string, unknown>>) {
  const tree = draw(Icon, { name: "memory", size: "row", ...props });
  const [box] = nodes(tree, "View");
  const [symbol] = nodes(tree, "SymbolView");
  if (box === undefined || symbol === undefined) throw new Error("No icon");
  return { box: styleOf(box), boxProps: box.props, symbol: symbol.props };
}

test("Icon: the name picks the symbol, the tone its colour, and a label makes it an image a screen reader reads", () => {
  onEach((kind) => {
    const { text, status } = env.theme.color;
    const plain = iconOf({ name: "search" });
    expect(plain.symbol.name).toBe(ICONS.search);
    expect(plain.symbol.tintColor).toBe(text.primary);
    expect(iconOf({ tone: "secondary" }).symbol.tintColor).toBe(text.secondary);
    expect(iconOf({ tone: "destructive" }).symbol.tintColor).toBe(
      status.destructive,
    );
    expect(iconOf({ tone: "onAccent" }).symbol.tintColor).toBe(text.onAccent);
    expect(iconOf({ tone: "accent" }).symbol.tintColor).toBe(
      env.theme.color.accent.fill,
    );
    expect(iconOf({ tone: "warning" }).symbol.tintColor).toBe(status.offline);
    expect(plain.boxProps.accessible).toBe(false);
    const named = iconOf({ accessibilityLabel: "Search" });
    expect({
      kind,
      a11y: [
        named.boxProps.accessibilityRole,
        named.boxProps.accessibilityLabel,
      ],
    }).toEqual({
      kind,
      a11y: ["image", "Search"],
    });
  });
});

test("Icon: inside a disabled control it takes the disabled colour, whatever its tone", () => {
  onEach((kind) => {
    const tree = draw(disabled(Icon), {
      name: "trash",
      size: "button",
      tone: "destructive",
    });
    expect({
      kind,
      tint: nodes(tree, "SymbolView")[0]?.props.tintColor,
    }).toEqual({
      kind,
      tint: env.theme.color.text.disabled,
    });
  });
});

test("useNativeIcon: a native host's glyph at the role's box and the tone's colour", () => {
  onEach((kind) => {
    let got: ReturnType<typeof useNativeIcon> | undefined;
    const probe = (props: r<Record<string, unknown>>) => {
      got = useNativeIcon("memory", props.role as string, props.tone as string);
      return null;
    };
    mount(probe, { role: "iconButtonSmall", tone: "secondary" });
    expect({
      kind,
      ios: got?.ios,
      size: got?.size,
      colour: got?.color,
    }).toEqual({
      kind,
      ios: ICONS.memory.ios,
      size: glyphOf("iconButtonSmall").box,
      colour: env.theme.color.text.secondary,
    });
  });
});

test("Icon: a glyph inside an avatar takes the avatar's role from the marks, and keeps its size at large text on both platforms", () => {
  onEach((kind) => {
    const roles = marks(env.theme).avatar;
    const drawn = (fontScale: number) => {
      env.window = { width: 390, height: 800, fontScale };
      return [
        iconOf({ size: { avatar: "header", part: "glyph" } }).box.width,
        iconOf({ size: { avatar: "list", part: "corner" } }).box.width,
        iconOf({ size: { avatar: "header", part: "corner" } }).box.width,
      ];
    };
    const expected = [
      roles.header.glyph,
      roles.list.cornerGlyph,
      roles.header.cornerGlyph,
    ];
    expect({ kind, sizes: drawn(1) }).toEqual({ kind, sizes: expected });
    expect({ kind, sizes: drawn(1.3) }).toEqual({ kind, sizes: expected });
  });
});
