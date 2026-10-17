import { expect, test } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { GROUP_ICON_GLYPHS } from "@common/contracts/http/group-icons";
import { ICONS } from "../../../packages/client/messenger/src/ui/icons";
import { NETWORKS } from "../../../packages/client/messenger/src/ui/networks";
import {
  draw,
  env,
  load,
  nodes,
  styleOf,
  symbols,
  useThemeKind,
} from "./ui.support";

const Icon = await load("components/Icon.tsx", "Icon");

const repo = (path: string) =>
  fileURLToPath(new URL(`../../../${path}`, import.meta.url));
const messenger = repo("packages/client/messenger");
const names = Object.keys(ICONS) as (keyof typeof ICONS)[];

test("an icon is the symbol of its semantic name, in the theme's colour", () => {
  useThemeKind("ios");
  const [symbol] = nodes(draw(Icon, { name: "search" }), "SymbolView");
  expect(symbol?.props).toMatchObject({
    name: { ios: "magnifyingglass", android: "search" },
    size: 22,
    tintColor: env.theme.colors.label,
  });
  // iOS asks the system for a colour that adapts to the appearance by itself.
  expect<unknown>(env.theme.colors.label).toEqual({ semantic: ["label"] });
  expect(
    symbols(draw(Icon, { name: "memory", color: "tint" }), "memory"),
  ).toHaveLength(1);
  useThemeKind("android");
  const [android] = symbols(
    draw(Icon, { name: "search", color: "tint" }),
    "search",
  );
  expect(android?.props.tintColor).toBe("#006971");
  useThemeKind("android-dark");
  const [dark] = symbols(
    draw(Icon, { name: "search", color: "tint" }),
    "search",
  );
  expect(dark?.props.tintColor).toBe("#4FD8E3");
});

test("an icon is hidden from screen readers unless it is given a label", () => {
  useThemeKind("ios");
  const [decor] = nodes(draw(Icon, { name: "info" }), "View");
  expect(decor?.props).toMatchObject({
    accessible: false,
    accessibilityElementsHidden: true,
    importantForAccessibility: "no-hide-descendants",
  });
  const [named] = nodes(draw(Icon, { name: "info", label: "Info" }), "View");
  expect(named?.props).toMatchObject({
    accessible: true,
    accessibilityRole: "image",
    accessibilityLabel: "Info",
  });
});

test("an icon follows the text size up to the compact cap, and never draws below the size asked for", () => {
  const drawn = (kind: "ios" | "android", fontScale: number, size?: number) => {
    useThemeKind(kind);
    env.window.fontScale = fontScale;
    const tree = draw(Icon, {
      name: "bell",
      ...(size === undefined ? {} : { size }),
    });
    const [box] = nodes(tree, "View");
    const [symbol] = symbols(tree, "bell");
    return {
      box: styleOf(box!).width,
      frame: styleOf(symbol!).width,
      size: symbol?.props.size,
    };
  };
  try {
    expect(drawn("ios", 1)).toEqual({ box: 22, frame: 22, size: 22 });
    expect(drawn("ios", 1.2)).toEqual({ box: 26, frame: 26, size: 26 });
    expect(drawn("ios", 1.2, 16)).toEqual({ box: 19, frame: 19, size: 19 });
    // Past the cap of the compact text roles (1.35) a fixed box still holds it.
    expect(drawn("ios", 3)).toEqual({ box: 30, frame: 30, size: 30 });
    expect(drawn("ios", 0.8)).toEqual({ box: 22, frame: 22, size: 22 });
    expect(drawn("android", 1)).toEqual({ box: 22, frame: 22, size: 22 });
    // A Material Symbol is a text glyph that React Native grows by the font
    // scale itself, so it is asked for the size that comes out as the box.
    expect(drawn("android", 1.5)).toEqual({ box: 30, frame: 30, size: 20 });
    expect(drawn("android", 0.8)).toEqual({ box: 22, frame: 22, size: 27.5 });
  } finally {
    env.window.fontScale = 1;
  }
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
  expect(Object.values(NETWORKS).map((network) => ICONS[network.icon])).toEqual(
    [
      { ios: "bubble.left.fill", android: "chat_bubble" },
      { ios: "camera.fill", android: "photo_camera" },
      { ios: "bolt.fill", android: "bolt" },
    ],
  );
});

test("the table is the one in ui.md section 1.8", () => {
  const doc = readFileSync(repo("docs/requirements/ui.md"), "utf8");
  const section = doc.slice(
    doc.indexOf("### 1.8 Icons"),
    doc.indexOf("### 1.9"),
  );
  const rows = section
    .split("\n")
    .filter((line) => line.startsWith("| ") && !line.startsWith("| ---"))
    .map((line) =>
      line.split("|").map((cell) => cell.split(/[\s,]+/u).filter(Boolean)),
    );
  for (const name of names) {
    const { ios, android } = ICONS[name];
    expect(
      rows.some(
        (cells) => cells[2]?.includes(ios) && cells[3]?.includes(android),
      ),
      `${name} (${ios}, ${android}) has a row in ui.md`,
    ).toBe(true);
  }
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
