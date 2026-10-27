import { afterEach, expect, test } from "bun:test";
import { ICONS } from "../../../packages/client/messenger/src/ui/icons";
import { balanceWidth } from "../../../packages/client/messenger/src/lib/tie";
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
    // A heading, and centred words, keep their last two words whatever the lines come to (AD5-3).
    expect(words({ textStyle: "heading", children: "A heading here" })).toBe(
      `A heading${TIED}here`,
    );
    expect(
      words({
        textStyle: "supporting",
        align: "center",
        children: "Centred words here",
      }),
    ).toBe(`Centred words${TIED}here`);
  });
});

test("Text: a message's words (`message`) keep their own numbers and are tied only at their last pair; a number is tied to its unit in other prose and nowhere else (AD5-3, AD5-8)", () => {
  const TIED = "\u00a0";
  const words = (props: r<Record<string, unknown>>) =>
    textStyleOf(Text, { textStyle: "body", ...props }).children;
  onEach(() => {
    expect(words({ children: "Pay 10 dollars at 8 pm", message: true })).toBe(
      `Pay 10 dollars at 8${TIED}pm`,
    );
    // Prose ties a number to its unit wherever it falls, and the last pair as before.
    expect(words({ children: "the 48 dp field is tall" })).toBe(
      `the 48${TIED}dp field is${TIED}tall`,
    );
    expect(words({ children: "up to 20 MB of room" })).toBe(
      `up to 20${TIED}MB of${TIED}room`,
    );
    // A noun that counts is no unit: the number may part from it.
    expect(words({ children: "up to 10,000 messages" })).toBe(
      `up to 10,000 messages`.replace(/ ([^ ]+)$/, `${TIED}$1`),
    );
    // A snippet, selectable words and a code are the person's or the system's as they are.
    expect(words({ children: "the 48 dp field", lines: 2 })).toBe(
      "the 48 dp field",
    );
    expect(words({ children: "the 48 dp field", selectable: true })).toBe(
      "the 48 dp field",
    );
    expect(words({ textStyle: "heading", children: "about 48 dp" })).toBe(
      `about 48${TIED}dp`,
    );
  });
});

/** The text the mounted component drew, and what it reports after layout. */
function laid(
  mounted: ReturnType<typeof mount>,
  lines: readonly { text: string; width: number }[],
): void {
  const [drawn] = nodes(mounted.tree, "Text");
  const report = drawn?.props.onTextLayout as
    ((event: unknown) => void) | undefined;
  report?.({ nativeEvent: { lines } });
  mounted.flush();
}

test("Text: the last pair stays tied while it holds; a pair that broke is set as the platform sets it; one that left a short line is tried without, and comes back if the text then ends on a word alone (AD5-3)", () => {
  const TIED = "\u00a0";
  const sentence = "Could not prepare suggestions.";
  const pair = `prepare${TIED}suggestions.`;
  const tied = `Could not ${pair}`;
  onEach(() => {
    env.window = { ...env.window, width: 390 };
    const mounted = mount(Text, { textStyle: "body", children: sentence });
    const children = () => nodes(mounted.tree, "Text")[0]?.props.children;
    const listening = () =>
      nodes(mounted.tree, "Text")[0]?.props.onTextLayout !== undefined;
    // iOS reads the lines once more for the balance pass: one line of nothing to balance ends it.
    const settled = () => {
      laid(mounted, [{ text: "x", width: 1 }]);
      return listening();
    };
    expect(children()).toBe(tied);
    // The pair broke across two lines: the platform sets the lines, and the text stops reading them.
    laid(mounted, [
      { text: "Could not", width: 70 },
      { text: "prepare", width: 70 },
      { text: "suggestions.", width: 90 },
    ]);
    expect(children()).toBe(sentence);
    expect(settled()).toBe(false);
    // A new window width asks again.
    env.window = { ...env.window, width: 430 };
    mounted.update({ textStyle: "body", children: sentence });
    expect(children()).toBe(tied);
    // Whole, but a short line before it: tried without the tie; the platform's lines end on a word alone, so the tie comes back.
    laid(mounted, [
      { text: "Could not", width: 70 },
      { text: pair, width: 150 },
    ]);
    expect(children()).toBe(sentence);
    expect(listening()).toBe(true);
    // A platform may report the tied lines again once the text is drawn without the tie: that is not the text without it.
    laid(mounted, [
      { text: "Could not", width: 70 },
      { text: pair, width: 150 },
    ]);
    expect(children()).toBe(sentence);
    expect(listening()).toBe(true);
    laid(mounted, [
      { text: "Could not prepare", width: 160 },
      { text: "suggestions.", width: 60 },
    ]);
    expect(children()).toBe(tied);
    expect(settled()).toBe(false);
    // The same, but the platform's lines do not end on a word alone: they stay.
    env.window = { ...env.window, width: 500 };
    mounted.update({ textStyle: "body", children: sentence });
    laid(mounted, [
      { text: "Could not", width: 70 },
      { text: pair, width: 150 },
    ]);
    laid(mounted, [
      { text: "Could", width: 40 },
      { text: "not prepare", width: 100 },
      { text: "suggestions. now", width: 120 },
    ]);
    expect(children()).toBe(sentence);
    expect(settled()).toBe(false);
  });
});

test("Text on iOS: uneven lines (a short one before the last) are set again at a narrower width, and the narrower width stays only if the lines come out the better (AD5-3)", () => {
  useThemeKind("ios");
  env.system.os = "ios";
  env.window = { ...env.window, width: 391 };
  const text = "Jom makan tengah hari lepas mesyuarat esok?";
  const TIED = "\u00a0";
  const pair = `mesyuarat${TIED}esok?`;
  const uneven = [
    { text: "Jom makan tengah", width: 215 },
    { text: "hari lepas", width: 108 },
    { text: pair, width: 190 },
  ];
  const orphan = [
    { text: "Jom makan tengah", width: 215 },
    { text: "hari lepas mesyuarat", width: 235 },
    { text: "esok?", width: 60 },
  ];
  // The tie settles first (a short line before the pair: tried without it, which ends on "esok?", so the tie stays).
  const settle = (view: ReturnType<typeof mount>) => {
    laid(view, uneven);
    laid(view, orphan);
  };
  const mounted = mount(Text, { textStyle: "body", children: text });
  const maxWidth = () =>
    (styleOf(nodes(mounted.tree, "Text")[0]!) as { maxWidth?: number })
      .maxWidth;
  expect(maxWidth()).toBeUndefined();
  settle(mounted);
  laid(mounted, uneven);
  // The narrowest width that keeps the three lines, with room for the model's error: narrower than the widest.
  const narrow = balanceWidth(uneven) ?? undefined;
  expect(narrow).toBeLessThan(215);
  expect(maxWidth()).toBe(narrow);
  // The lines at that width: no more of them, none shorter than the shortest was: kept.
  laid(mounted, [
    { text: "Jom makan", width: 135 },
    { text: "tengah hari lepas", width: 191 },
    { text: pair, width: 190 },
  ]);
  expect(maxWidth()).toBe(narrow);
  expect(nodes(mounted.tree, "Text")[0]?.props.onTextLayout).toBeUndefined();
  // Another text: its narrower lines are worse (a line more), so it goes back to the platform's width.
  env.window = { ...env.window, width: 392 };
  mounted.update({ textStyle: "body", children: text });
  expect(maxWidth()).toBeUndefined();
  settle(mounted);
  laid(mounted, uneven);
  expect(maxWidth()).toBeDefined();
  laid(mounted, [
    { text: "Jom makan", width: 135 },
    { text: "tengah hari", width: 120 },
    { text: "lepas", width: 50 },
    { text: pair, width: 190 },
  ]);
  expect(maxWidth()).toBeUndefined();
  // The same pass runs on Android (AD5-3): its high-quality breaking does not even out a short line either.
  useThemeKind("android");
  env.system.os = "android";
  const android = mount(Text, { textStyle: "body", children: text });
  settle(android);
  laid(android, uneven);
  expect(
    (styleOf(nodes(android.tree, "Text")[0]!) as { maxWidth?: number })
      .maxWidth,
  ).toBe(narrow);
});

test("Text: a balance attempt that came out with another line is set again a little wider, and given up when that is not narrower than the text was (AD5-3)", () => {
  useThemeKind("ios");
  env.system.os = "ios";
  env.window = { ...env.window, width: 394 };
  const words = "aaaa bbbb cccc dd eeee ffff gggg";
  const uneven = [
    { text: "aaaa bbbb cccc", width: 300 },
    { text: "dd", width: 40 },
    { text: "eeee ffff gggg", width: 290 },
  ];
  // A heading, whose last pair is tied whatever the lines come to, so only the balance pass reads its lines.
  const mounted = mount(Text, {
    textStyle: "heading",
    align: "center",
    children: words,
  });
  const maxWidth = () =>
    (styleOf(nodes(mounted.tree, "Text")[0]!) as { maxWidth?: number })
      .maxWidth;
  laid(mounted, uneven);
  const first = balanceWidth(uneven, true) ?? 0;
  expect(maxWidth()).toBe(first);
  // A line more at that width: again, 6 % wider.
  laid(mounted, [...uneven, { text: "gggg", width: 70 }]);
  expect(maxWidth()).toBe(Math.ceil(first * 1.06));
  // The better set at the wider width is kept.
  laid(mounted, [
    { text: "aaaa bbbb", width: 200 },
    { text: "cccc dd eeee", width: 250 },
    { text: "ffff gggg", width: 200 },
  ]);
  expect(maxWidth()).toBe(Math.ceil(first * 1.06));
  expect(nodes(mounted.tree, "Text")[0]?.props.onTextLayout).toBeUndefined();
});

test("Text: a text that may wrap is laid out but not painted until its balance pass has settled, so no layout is painted twice; a short one is drawn at once (OWN-6, T13)", () => {
  const long =
    "Jom makan tengah hari lepas mesyuarat esok? Kita jumpa di lobi pukul dua belas, jangan lupa bawa laptop.";
  const opacityOf = (view: ReturnType<typeof mount>) =>
    (styleOf(nodes(view.tree, "Text")[0]!) as { opacity?: number }).opacity;
  onEach(() => {
    const view = mount(Text, { textStyle: "body", children: long });
    // Before its first layout: laid out, not painted.
    expect(opacityOf(view)).toBe(0);
    // One line of nothing to balance: the first layout is the last, and it is painted.
    laid(view, [{ text: long, width: 320 }]);
    expect(opacityOf(view)).toBeUndefined();
    // A text the window cannot wrap is never held back.
    const short = mount(Text, { textStyle: "body", children: "Settings" });
    expect(opacityOf(short)).toBeUndefined();
  });
  // A text size set while the app runs is its own view, laid out as at a cold start.
  env.window = { ...env.window, fontScale: 1 };
  const first = mount(Text, { textStyle: "body", children: "Settings" });
  const keyOf = () =>
    (nodes(first.tree, "Text")[0] as unknown as { key: unknown }).key;
  const before = keyOf();
  env.window = { ...env.window, fontScale: 1.3 };
  first.update({ textStyle: "body", children: "Settings" });
  expect(keyOf()).not.toBe(before);
});

test("Text: a text whose balance pass does not report within the cap is painted as the platform set it, and the pass stops, so nothing is set again after it was shown (OWN-6, T13)", async () => {
  const long =
    "Jom makan tengah hari lepas mesyuarat esok? Kita jumpa di lobi pukul dua belas, jangan lupa bawa laptop.";
  useThemeKind("ios");
  const view = mount(Text, { textStyle: "body", children: long });
  view.flush();
  const first = nodes(view.tree, "Text")[0]!;
  expect((styleOf(first) as { opacity?: number }).opacity).toBe(0);
  expect(first.props.onTextLayout).toBeDefined();
  await new Promise((resolve) => setTimeout(resolve, 200));
  view.flush();
  const shown = nodes(view.tree, "Text")[0]!;
  expect((styleOf(shown) as { opacity?: number }).opacity).toBeUndefined();
  expect(shown.props.onTextLayout).toBeUndefined();
});

test("Text: a short text that ends on a stub is balanced on both platforms (AD5-3)", () => {
  const words = "1,000,000 AI-memorised messages a month";
  const stub = [
    { text: "1,000,000 AI-memorised messages", width: 365 },
    { text: "a\u00a0month", width: 82 },
  ];
  for (const kind of ["ios", "android"] as const) {
    useThemeKind(kind);
    env.system.os = kind;
    env.window = { ...env.window, width: kind === "ios" ? 395 : 396 };
    const mounted = mount(Text, { textStyle: "body", children: words });
    laid(mounted, stub);
    const maxWidth = (
      styleOf(nodes(mounted.tree, "Text")[0]!) as { maxWidth?: number }
    ).maxWidth;
    expect(maxWidth).toBe(balanceWidth(stub) ?? undefined);
    expect(maxWidth).toBeLessThan(365);
  }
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

test("Text on iOS: a centred heading whose last line is a stub is set again at the narrowest width that keeps its lines, and stays centred; Android reads it too, and stops when its own lines are even (AD5-3)", () => {
  useThemeKind("ios");
  env.system.os = "ios";
  env.window = { ...env.window, width: 393 };
  const heading = "Your Space makes its memories from the chats you pick";
  const stub = [
    { text: "Your Space makes its", width: 385 },
    { text: "memories from the chats", width: 445 },
    { text: "you pick", width: 149 },
  ];
  const mounted = mount(Text, {
    textStyle: "heading",
    align: "center",
    children: heading,
  });
  const style = () =>
    styleOf(nodes(mounted.tree, "Text")[0]!) as {
      maxWidth?: number;
      alignSelf?: string;
    };
  expect(style().maxWidth).toBeUndefined();
  laid(mounted, stub);
  // The narrowest width that keeps the three lines, narrower than the widest, centred in its place.
  const narrow = balanceWidth(stub, true) ?? undefined;
  expect(narrow).toBeLessThan(445);
  expect(style().maxWidth).toBe(narrow);
  expect(style().alignSelf).toBe("center");
  // Set at that width: no more lines, the shortest not shorter than the stub was: kept, and the text stops reading.
  laid(mounted, [
    { text: "Your Space makes", width: 330 },
    { text: "its memories from", width: 350 },
    { text: "the chats you pick", width: 360 },
  ]);
  expect(style().maxWidth).toBe(narrow);
  expect(nodes(mounted.tree, "Text")[0]?.props.onTextLayout).toBeUndefined();
  useThemeKind("android");
  env.system.os = "android";
  const android = mount(Text, {
    textStyle: "heading",
    align: "center",
    children: heading,
  });
  // Android's balanced breaking gives even lines: it reads them, finds nothing to do, and stops reading.
  expect(nodes(android.tree, "Text")[0]?.props.onTextLayout).toBeDefined();
  laid(android, [
    { text: "Your Space makes", width: 330 },
    { text: "its memories from", width: 350 },
    { text: "the chats you pick", width: 360 },
  ]);
  expect(nodes(android.tree, "Text")[0]?.props.onTextLayout).toBeUndefined();
  expect(
    (styleOf(nodes(android.tree, "Text")[0]!) as { maxWidth?: number })
      .maxWidth,
  ).toBeUndefined();
});
