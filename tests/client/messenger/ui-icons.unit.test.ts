import { expect, test } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { GROUP_ICON_GLYPHS } from "@common/contracts/http/group-icons";
import {
  ICONS,
  heroFit,
  opticalFit,
} from "../../../packages/client/messenger/src/ui/icons";
import { draw, env, load, nodes, symbols, useThemeKind } from "./ui.support";

const Icon = await load("primitives/Icon.tsx", "Icon");

const repo = (path: string) =>
  fileURLToPath(new URL(`../../../${path}`, import.meta.url));
const messenger = repo("packages/client/messenger");
const names = Object.keys(ICONS) as (keyof typeof ICONS)[];

test("an icon is the symbol of its semantic name, in its tone's colour", () => {
  useThemeKind("ios");
  const [symbol] = nodes(
    draw(Icon, { name: "search", size: "row" }),
    "SymbolView",
  );
  expect(symbol?.props).toMatchObject({
    name: { ios: "magnifyingglass", android: "search" },
    tintColor: env.theme.color.text.primary,
  });
  // iOS asks the system for a colour that adapts to the appearance by itself.
  expect<unknown>(env.theme.color.text.primary).toEqual({
    semantic: ["label"],
  });
  useThemeKind("android");
  const [android] = symbols(
    draw(Icon, { name: "search", size: "row" }),
    "search",
  );
  expect(android?.props.tintColor).toBe("#171717");
  useThemeKind("android-dark");
  const [dark] = symbols(draw(Icon, { name: "search", size: "row" }), "search");
  expect(dark?.props.tintColor).toBe("#EDEDED");
});

/** The side of the square the SF Symbol of an icon is drawn into, on iOS. */
function symbolSide(
  name: keyof typeof ICONS,
  size: unknown,
  matched = false,
): number {
  const [symbol] = nodes(
    draw(Icon, { name, size, ...(matched ? { matched: true } : {}) }),
    "SymbolView",
  );
  return (symbol?.props.style as { width: number }).width;
}

test("only the plan glyphs, `matched`, are drawn larger than their square on iOS so their ink is as high as `person`'s; every other symbol keeps its natural size (AD4-5, AD5-2)", () => {
  useThemeKind("ios");
  const person = symbolSide("person", "row");
  // Fitted by its longer side, `person.2` and `briefcase` came out at 70 % and 85 % of `person`'s height.
  expect(symbolSide("people", "row", true) / person).toBe(opticalFit("people"));
  expect(symbolSide("work", "row", true) / person).toBe(opticalFit("work"));
  for (const name of ["people", "work"] as const) {
    expect(opticalFit(name)).toBeGreaterThan(1);
    expect(opticalFit(name)).toBeLessThan(1.6);
  }
  expect(opticalFit("person")).toBe(1);
  // Among other symbols (the Space's rows, the icon picker, the benefit tiles) a wide symbol is not fitted: it
  // would outsize its neighbours in every column it shares (AD5-2).
  for (const size of ["row", "iconButton", "body"] as const) {
    expect(symbolSide("people", size)).toBe(symbolSide("person", size));
    expect(symbolSide("work", size)).toBe(symbolSide("person", size));
  }
  // The hero's disc: the wide and low `person.2` reads light beside the gift and the stack, so it takes one point more
  // than its square, a step smaller than the plan trio's fit (main-r5-merge-1); the others stay natural.
  expect(symbolSide("people", "hero") / symbolSide("person", "hero")).toBe(
    heroFit("people"),
  );
  expect(heroFit("people")).toBeGreaterThan(1);
  expect(heroFit("people")).toBeLessThan(opticalFit("people"));
  expect(heroFit("gift")).toBe(1);
  expect(symbolSide("work", "hero")).toBe(symbolSide("person", "hero"));
  // A glyph inside an avatar keeps its own fit; so does every symbol not listed.
  expect(symbolSide("people", { avatar: "list", part: "glyph" })).toBe(
    symbolSide("person", { avatar: "list", part: "glyph" }),
  );
  expect(symbolSide("search", "row", true)).toBe(person);
  useThemeKind("android");
  expect(symbolSide("people", "row", true)).toBe(symbolSide("person", "row"));
});

test("Requests has its own glyph, not the invite glyph that means adding (AD4-10)", () => {
  expect(ICONS.requests).not.toEqual(ICONS.invite);
  expect(ICONS.requests.ios).not.toBe(ICONS.invite.ios);
  expect(ICONS.requests.android).not.toBe(ICONS.invite.android);
});

test("an icon is hidden from screen readers unless it is given a label", () => {
  useThemeKind("ios");
  const [decor] = nodes(draw(Icon, { name: "info", size: "row" }), "View");
  expect(decor?.props).toMatchObject({
    accessible: false,
    accessibilityElementsHidden: true,
    importantForAccessibility: "no-hide-descendants",
  });
  const [named] = nodes(
    draw(Icon, { name: "info", size: "row", accessibilityLabel: "Info" }),
    "View",
  );
  expect(named?.props).toMatchObject({
    accessible: true,
    accessibilityRole: "image",
    accessibilityLabel: "Info",
  });
});

/** The names a symbol set declares, read from the pinned packages. */
function symbolSets() {
  const symbolsDir = dirname(Bun.resolveSync("expo-symbols", messenger));
  const android = JSON.parse(
    readFileSync(join(symbolsDir, "android/symbols.json"), "utf8"),
  ) as Record<string, number>;
  const sfEntry = Bun.resolveSync("sf-symbols-typescript", symbolsDir);
  const sf = readFileSync(join(dirname(sfEntry), "index.d.ts"), "utf8");
  return { android, sf };
}

test("every semantic name has an SF Symbol and a Material Symbol that exist, and no two names share a pair", () => {
  const sets = symbolSets();
  const pairs = new Set<string>();
  for (const name of names) {
    const { ios, android } = ICONS[name];
    expect(ios, `${name} has an SF Symbol`).not.toBe("");
    expect(android, `${name} has a Material Symbol`).not.toBe("");
    expect(sets.sf, `${name}: SF Symbol ${ios}`).toContain(`'${ios}'`);
    expect(sets.android, `${name}: Material Symbol ${android}`).toHaveProperty(
      android,
    );
    pairs.add(`${ios}|${android}`);
  }
  expect(pairs.size).toBe(names.length);
});

test("the table covers every Space glyph the contract offers and the network badge marks", () => {
  for (const glyph of GROUP_ICON_GLYPHS) expect(names).toContain(glyph);
  // A network's generic symbol, for a symbol's slot; badges and tiles draw the real logo.
  expect([ICONS.whatsapp, ICONS.instagram, ICONS.messenger]).toEqual([
    { ios: "bubble.left.fill", android: "chat_bubble" },
    { ios: "camera.fill", android: "photo_camera" },
    { ios: "bolt.fill", android: "bolt" },
  ]);
});

test("Encryption's lock is the outline glyph, like every other row glyph, and a voice message has a glyph of its own, not the document's (AD1-28, AD0-96)", () => {
  expect(ICONS.lock.ios).toBe("lock");
  expect(ICONS.voice).toEqual({ ios: "waveform", android: "graphic_eq" });
  expect(ICONS.voice).not.toEqual(ICONS.document);
});

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === "node_modules" || entry.name === ".expo") return [];
    const path = join(dir, entry.name);
    return entry.isDirectory() ? sourceFiles(path) : [path];
  });
}

test("nothing imports or depends on lucide-react-native, and expo-symbols is a direct dependency", () => {
  const holders = [
    ...sourceFiles(messenger),
    ...sourceFiles(repo("packages/common")),
    repo("bun.lock"),
  ].filter(
    (path) =>
      /\.(?:tsx?|json|js|lock)$/u.test(path) &&
      readFileSync(path, "utf8").includes("lucide-react-native"),
  );
  expect(holders).toEqual([]);
  const manifest = JSON.parse(
    readFileSync(join(messenger, "package.json"), "utf8"),
  ) as { dependencies: Record<string, string> };
  expect(manifest.dependencies["expo-symbols"]).toBe("57.0.3");
  expect(manifest.dependencies).not.toHaveProperty("lucide-react-native");
});
