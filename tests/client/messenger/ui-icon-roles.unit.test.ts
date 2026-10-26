import { afterEach, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  FONT_SCALE_MAX,
  FONT_SCALE_MAX_COMPACT,
} from "../../../packages/client/messenger/src/limits";
import {
  dpForSp,
  spForDp,
} from "../../../packages/client/messenger/src/ui/theme/fontScale";
import {
  draw,
  env,
  load,
  mount,
  nodes,
  styleOf,
  symbols,
  text,
  themeOf,
  useThemeKind,
  type ThemeKind,
} from "./ui.support";
import { glyphOf } from "./ui-glyph.support";

// Icons follow their text (C142, R-11): beside words a glyph is 1em of the
// words' type style and grows with them; on its own it is one standalone size
// per platform that grows with the text. These tests pin the ratio of glyph to
// text per role on both platforms, and the growth with the font scale, from the
// text the kit draws (not from the glyph's own table).

const Icon = await load("primitives/Icon.tsx", "Icon");
const Text = await load("primitives/Text.tsx", "Text");
const IconsPage = await load("catalogue/primitives/iconsPage.tsx", "IconsPage");
const { useNativeIcon, useNativeSymbol } =
  (await import("../../../packages/client/messenger/src/ui/symbols")) as unknown as {
    useNativeIcon: (
      name: string,
      role: string,
      tone?: string,
    ) => { size: number };
    useNativeSymbol: (
      name: string,
      role: string,
      tone: string,
    ) => { size: number };
  };

/** The roles beside words: each is named for the type style of the words. */
const BESIDE = [
  "body",
  "supporting",
  "caption",
  "micro",
  "button",
  "smallButton",
] as const;
/** The roles on their own, with the standalone size each draws at on each platform (default text size). */
const ALONE = {
  ios: { iconButton: 22, iconButtonSmall: 17, row: 22, hero: 28 },
  android: { iconButton: 24, iconButtonSmall: 20, row: 24, hero: 32 },
} as const;
const PLATFORMS: readonly ("ios" | "android")[] = ["ios", "android"];
const SCALES = [0.8, 1, 1.15, 1.3, 1.5, 2, 3];

afterEach(() => {
  useThemeKind("ios");
  env.system.os = "ios";
  env.window = { width: 390, height: 800, fontScale: 1 };
});

function on(kind: ThemeKind, fontScale: number): void {
  useThemeKind(kind);
  env.system.os = kind === "android" ? "android" : "ios";
  env.window = { width: 390, height: 800, fontScale };
}

/** What an `Icon` of a role draws: the square it takes and the size its symbol is asked for. */
function iconOf(role: string): { box: number; requested: number } {
  const tree = draw(Icon, { name: "memory", size: role });
  const [box] = nodes(tree, "View");
  const [symbol] = symbols(tree, "memory");
  if (box === undefined || symbol === undefined) throw new Error("No icon");
  return {
    box: styleOf(box).width as number,
    requested: symbol.props.size as number,
  };
}

/** The words of a style as the kit draws them: their size and the cap the text keeps to. */
function wordsOf(style: string): { size: number; cap: number } {
  const [drawn] = nodes(
    draw(Text, { textStyle: style, children: "Members" }),
    "Text",
  );
  if (drawn === undefined) throw new Error("No text drawn");
  return {
    size: styleOf(drawn).fontSize as number,
    cap: drawn.props.maxFontSizeMultiplier as number,
  };
}

test("beside words, a glyph is exactly 1em of the words at the default size, on both platforms", () => {
  for (const kind of PLATFORMS) {
    on(kind, 1);
    for (const role of BESIDE) {
      const words = wordsOf(role);
      const icon = iconOf(role);
      // Ratio of glyph to text is 1.0, and the symbol is asked for the words' own size.
      expect({ kind, role, ratio: icon.box / words.size }).toEqual({
        kind,
        role,
        ratio: 1,
      });
      expect({ kind, role, requested: icon.requested }).toEqual({
        kind,
        role,
        requested: words.size,
      });
    }
  }
});

test("the glyph beside words is 1em of one style on both platforms: the style differs by platform, the rule does not", () => {
  // A labelled button's words are 17 pt on iOS and 16 sp on Android (and a small button's 15 and 14): the glyph is each of those.
  expect(wordsOf("button").size).toBe(17);
  expect(glyphOf("button").box).toBe(17);
  on("android", 1);
  expect(wordsOf("button").size).toBe(16);
  expect(glyphOf("button").box).toBe(16);
  expect(glyphOf("smallButton").box).toBe(14);
  expect(glyphOf("caption").box).toBe(12);
});

test("on iOS a glyph beside words grows with them, up to the style's own cap, and shrinks with them", () => {
  for (const role of BESIDE) {
    for (const fontScale of SCALES) {
      on("ios", fontScale);
      const words = wordsOf(role);
      const icon = iconOf(role);
      const drawn = words.size * Math.min(fontScale, words.cap);
      expect({ role, fontScale, ratio: icon.box / drawn }).toEqual({
        role,
        fontScale,
        ratio: 1,
      });
      expect(icon.requested).toBe(icon.box);
    }
  }
  // Compact styles stop sooner than running text.
  on("ios", 3);
  expect(wordsOf("micro").cap).toBe(FONT_SCALE_MAX_COMPACT);
  expect(iconOf("micro").box).toBeCloseTo(11 * FONT_SCALE_MAX_COMPACT, 6);
  expect(wordsOf("body").cap).toBe(FONT_SCALE_MAX);
  expect(iconOf("body").box).toBe(17 * FONT_SCALE_MAX);
});

/**
 * What Android draws a size in sp at, in dp, at a font scale: its
 * FontScaleConverterFactory tables (the system's non-linear curve), between
 * their sample sizes linearly.
 */
const CURVE: Record<number, Record<number, number>> = {
  1.3: { 11: 14.3, 12: 15.6, 14: 18.8, 16: 20.2, 24: 26.4 },
  1.5: { 11: 16.5, 12: 18, 14: 22, 16: 23, 24: 28 },
  2: { 11: 22, 12: 24, 14: 26, 16: 28, 24: 36 },
};

test("on Android a glyph beside words is the dp its words' sp comes out at on the system's curve, and is asked for in sp so it draws there", () => {
  for (const [scale, sizes] of Object.entries(CURVE)) {
    const fontScale = Number(scale);
    on("android", fontScale);
    for (const role of BESIDE) {
      const words = wordsOf(role);
      const icon = iconOf(role);
      // What the words come out at: the curve, held to the style's cap (React Native's text does).
      const curved = sizes[words.size] ?? Number.NaN;
      const drawn = Math.min(curved, words.size * words.cap);
      expect({ role, fontScale, box: icon.box }).toEqual({
        role,
        fontScale,
        box: expect.closeTo(drawn, 6) as unknown as number,
      });
      // The symbol is text in sp: asked for what the system draws at the box.
      expect(dpForSp(icon.requested, fontScale)).toBeCloseTo(icon.box, 6);
    }
  }
  // It grows with the text on Android too (the glyphs used to keep their dp).
  on("android", 1.3);
  expect(iconOf("body").box).toBeGreaterThan(16);
  expect(iconOf("body").requested).toBeLessThan(iconOf("body").box);
});

test("on its own a glyph is one standalone size per platform, the same for buttons, bars and a row's glyph", () => {
  for (const kind of PLATFORMS) {
    on(kind, 1);
    const sizes = Object.fromEntries(
      Object.keys(ALONE[kind]).map((role) => [role, iconOf(role).box]),
    );
    expect({ kind, sizes }).toEqual({ kind, sizes: ALONE[kind] });
    expect(iconOf("iconButton").box).toBe(iconOf("row").box);
    // A labelled button's glyph and an icon button's are different roles.
    expect(iconOf("button").box).toBeLessThan(iconOf("iconButton").box);
  }
});

test("a standalone glyph grows with the text on both platforms, to the compact cap, and never draws smaller than its role", () => {
  for (const kind of PLATFORMS) {
    for (const [role, glyph] of Object.entries(ALONE[kind])) {
      on(kind, 1);
      expect(iconOf(role).box).toBe(glyph);
      on(kind, 0.8);
      expect(iconOf(role).box).toBe(glyph);
      // At twice the text size every role has grown (a large glyph on Android's curve, as large text does, grows last).
      on(kind, 2);
      const grown = iconOf(role).box;
      expect({ kind, role, grows: grown > glyph }).toEqual({
        kind,
        role,
        grows: true,
      });
      on(kind, 3);
      const capped = iconOf(role);
      expect(capped.box).toBeCloseTo(glyph * FONT_SCALE_MAX_COMPACT, 6);
      if (kind === "ios") expect(capped.requested).toBe(capped.box);
      else expect(dpForSp(capped.requested, 3)).toBeCloseTo(capped.box, 6);
    }
  }
  // iOS scales linearly (22 -> 26.4 at 1.2); Android along its curve (24 sp is 26.4 dp at 1.3).
  on("ios", 1.2);
  expect(iconOf("iconButton").box).toBeCloseTo(26.4, 6);
  on("android", 1.3);
  expect(iconOf("iconButton").box).toBeCloseTo(26.4, 6);
});

test("a hero glyph grows with the text but stays inside its tile at the cap", () => {
  for (const kind of PLATFORMS) {
    on(kind, 3);
    expect(iconOf("hero").box).toBeLessThan(themeOf(kind).size.tile.hero);
    expect(iconOf("row").box).toBeLessThan(themeOf(kind).size.tile.row + 20);
  }
});

test("a glyph inside an avatar and one that fits a box of its own keep their size at every text size", () => {
  for (const kind of PLATFORMS) {
    const at = (fontScale: number) => {
      on(kind, fontScale);
      const avatar = draw(Icon, {
        name: "memory",
        size: { avatar: "header", part: "glyph" },
      });
      const fits = draw(Icon, { name: "memory", size: { fits: 30 } });
      return [avatar, fits].map(
        (tree) => styleOf(nodes(tree, "View")[0]!).width,
      );
    };
    expect(at(2)).toEqual(at(1));
    expect(at(1)[1]).toBe(30);
  }
});

/** The sizes a native host's two helpers give a role, with the symbols they draw (Android) recorded in `env.native.drawn`. */
async function nativeSizes(
  kind: "ios" | "android",
  role: string,
  fontScale: number,
): Promise<{ icon: number; symbol: number } | undefined> {
  on(kind, fontScale);
  let got: { icon: number; symbol: number } | undefined;
  const probe = () => {
    got = {
      icon: useNativeIcon("memory", role, "secondary").size,
      symbol: useNativeSymbol("memory", role, "primary").size,
    };
    return null;
  };
  env.native.drawn.length = 0;
  env.system.os = kind;
  mount(probe, {}).flush();
  await new Promise<void>((done) => setTimeout(done, 0));
  env.system.os = "ios";
  return got;
}

test("a native host's glyph is the same size as the Icon of its role, and Android draws its image at that size", async () => {
  for (const kind of PLATFORMS)
    for (const fontScale of [1, 1.3])
      for (const role of Object.keys(themeOf(kind).size.icon)) {
        const got = await nativeSizes(kind, role, fontScale);
        const box = iconOf(role).box;
        expect({ kind, fontScale, role, got }).toEqual({
          kind,
          fontScale,
          role,
          got: { icon: box, symbol: box },
        });
        expect(
          kind === "android" ? env.native.drawn.map((one) => one.size) : [],
        ).toEqual(kind === "android" ? env.native.drawn.map(() => box) : []);
      }
});

test("the font curve: dpForSp is the system's table and the inverse of spForDp", () => {
  expect(dpForSp(14, 1)).toBe(14);
  expect(dpForSp(14, 0.85)).toBeCloseTo(11.9, 6);
  expect(dpForSp(14, 1.3)).toBeCloseTo(18.8, 6);
  expect(dpForSp(16, 1.3)).toBeCloseTo(20.2, 6);
  expect(dpForSp(24, 2)).toBeCloseTo(36, 6);
  // Between two tables it blends them; past the last it scales that one.
  expect(dpForSp(14, 1.4)).toBeGreaterThan(dpForSp(14, 1.3));
  expect(dpForSp(14, 1.4)).toBeLessThan(dpForSp(14, 1.5));
  expect(dpForSp(14, 2.5)).toBeCloseTo((26 * 2.5) / 2, 6);
  for (const scale of [0.85, 1, 1.15, 1.3, 1.5, 1.8, 2])
    for (const sp of [7, 11, 14, 16, 18, 24, 30])
      expect(spForDp(dpForSp(sp, scale), scale)).toBeCloseTo(sp, 6);
});

test("the Icons catalogue page shows every role beside its words on both platforms", () => {
  for (const kind of PLATFORMS) {
    on(kind, 1);
    const page = text(draw(IconsPage, {}));
    for (const role of [...BESIDE, ...Object.keys(ALONE[kind])])
      expect({ kind, role, shown: page.includes(`${role}:`) }).toEqual({
        kind,
        role,
        shown: true,
      });
  }
});

/** The source files of the kit outside the theme and the catalogue, which hold the roles and the sample pages. */
function kitSources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory())
      return entry.name === "theme" || entry.name === "catalogue"
        ? []
        : kitSources(path);
    return /\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

test("no kit file outside the theme names an icon's size: it reads a role, and the native helpers take one", () => {
  const root = fileURLToPath(
    new URL("../../../packages/client/messenger/src/ui", import.meta.url),
  );
  const found: string[] = [];
  for (const path of kitSources(root)) {
    const source = readFileSync(path, "utf8");
    // A role's glyph read out of the theme, or a size handed to a symbol.
    if (/size\.icon(?:\.\w+|\[[^\]]*\])\.glyph/.test(source)) found.push(path);
    if (/size=\{\{\s*points\b/.test(source)) found.push(path);
    if (/useNativeSymbol\([^)]*,\s*\d/.test(source)) found.push(path);
  }
  expect(found).toEqual([]);
});
