import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { ICONS } from "../../../packages/client/messenger/src/ui/icons";
import { env, load } from "./ui.support";

const { holdSplashUntil } =
  await import("../../../packages/client/messenger/src/ui/splash");
const holdSplashForIcons = (await load(
  "screens/AppRoot.tsx",
  "holdSplashForIcons",
)) as unknown as (report: (error: unknown) => void) => void;
const { BAR_SYMBOLS, loadSymbolFont, nativeSymbolOf, warmNativeSymbols } =
  await import("../../../packages/client/messenger/src/ui/symbols");
const { ANDROID_SIZES } =
  await import("../../../packages/client/messenger/src/ui/theme/sizes");

// The Android icon font and the splash held for it (the root layout), and the
// Material Symbols drawn to images for native bars (NU-03, NU-04).

const layout = readFileSync(
  fileURLToPath(
    new URL(
      "../../../packages/client/messenger/app/_layout.tsx",
      import.meta.url,
    ),
  ),
  "utf8",
);

/** Runs a test on a platform, with the stand-ins for the native modules reset. */
async function on(
  os: "ios" | "android",
  run: () => Promise<void>,
): Promise<void> {
  env.system.os = os;
  env.native.drawn.length = 0;
  env.native.fonts.length = 0;
  env.native.events.length = 0;
  try {
    await run();
  } finally {
    env.system.os = "ios";
    env.native.fontLoad = () => Promise.resolve();
    env.native.draw = (symbol, size, color) =>
      Promise.resolve({ uri: `${symbol}:${String(size)}:${color}` });
  }
}

/** Lets the promises already resolved run their continuations. */
const settle = () => new Promise<void>((done) => setTimeout(done, 0));

test("Android loads the Material Symbols font once up front, in the weight SymbolView uses; iOS loads none", async () => {
  await on("android", async () => {
    await loadSymbolFont();
    expect(env.native.fonts).toEqual([{ MaterialSymbols_400Regular: 7 }]);
  });
  await on("ios", async () => {
    await loadSymbolFont();
    expect(env.native.fonts).toEqual([]);
  });
});

test("the splash is held in the same tick the font starts loading and hides only once it is loaded", async () => {
  await on("android", async () => {
    let loaded!: () => void;
    env.native.fontLoad = () =>
      new Promise<void>((done) => {
        loaded = done;
      });
    const reported: unknown[] = [];
    const held = holdSplashUntil(loadSymbolFont(), (error: unknown) =>
      reported.push(error),
    );
    // The hold is taken synchronously, with the font's load already asked for.
    expect(env.native.events).toEqual(["font", "prevent"]);
    await settle();
    expect(env.native.events).toEqual(["font", "prevent"]);
    loaded();
    await held;
    expect(env.native.events).toEqual(["font", "prevent", "hide"]);
    expect(reported).toEqual([]);
  });
});

test("a font that fails to load is reported and the splash still hides", async () => {
  await on("android", async () => {
    const failure = new Error("font_missing");
    env.native.fontLoad = () => Promise.reject(failure);
    const reported: unknown[] = [];
    await holdSplashUntil(loadSymbolFont(), (error: unknown) =>
      reported.push(error),
    );
    expect(reported).toEqual([failure]);
    expect(env.native.events).toEqual(["font", "prevent", "hide"]);
  });
});

test("the root layout takes the splash hold at module scope, reporting a font that fails to the error reporter", () => {
  const hold = layout.indexOf("holdSplashForIcons(reportError)");
  expect(hold).toBeGreaterThan(-1);
  expect(hold).toBeLessThan(layout.indexOf("function RootLayout"));
});

test("holdSplashForIcons holds the splash for the icon font in the tick it is called, and reports a failed load", async () => {
  await on("android", async () => {
    let loaded!: () => void;
    env.native.fontLoad = () =>
      new Promise<void>((done) => {
        loaded = done;
      });
    holdSplashForIcons(() => undefined);
    expect(env.native.events).toEqual(["font", "prevent"]);
    loaded();
    await settle();
    expect(env.native.events).toEqual(["font", "prevent", "hide"]);
  });
  await on("android", async () => {
    const failure = new Error("font_missing");
    env.native.fontLoad = () => Promise.reject(failure);
    const reported: unknown[] = [];
    holdSplashForIcons((error: unknown) => reported.push(error));
    await settle();
    expect(reported).toEqual([failure]);
    expect(env.native.events).toEqual(["font", "prevent", "hide"]);
  });
});

test("on Android a bar symbol is drawn once per name, size and colour, and read back from what is drawn", async () => {
  await on("android", async () => {
    expect(nativeSymbolOf("search", 24, "#101010").android).toBeNull();
    await Promise.all([
      warmNativeSymbols(["search", "close"], 24, "#101010"),
      warmNativeSymbols(["search"], 24, "#101010"),
    ]);
    // Two requests at the same time drew each symbol once.
    expect(env.native.drawn).toEqual([
      { symbol: "search", size: 24, color: "#101010" },
      { symbol: "close", size: 24, color: "#101010" },
    ]);
    expect(nativeSymbolOf("search", 24, "#101010")).toEqual({
      ios: "magnifyingglass",
      android: { uri: "search:24:#101010" },
    });
    await warmNativeSymbols(["search"], 24, "#101010");
    expect(env.native.drawn).toHaveLength(2);
    // Another size or colour is another image.
    await warmNativeSymbols(["search"], 20, "#101010");
    await warmNativeSymbols(["search"], 24, "#F0F0F0");
    expect(env.native.drawn.map((request) => request.size)).toEqual([
      24, 24, 20, 24,
    ]);
    expect(nativeSymbolOf("search", 24, "#F0F0F0").android).toEqual({
      uri: "search:24:#F0F0F0",
    });
    expect(nativeSymbolOf("search", 24, "#202020").android).toBeNull();
  });
});

test("a symbol that fails to draw is reported and not remembered, so the next request tries again", async () => {
  await on("android", async () => {
    const failure = new Error("render_failed");
    env.native.draw = () => Promise.reject(failure);
    env.native.reported.length = 0;
    // The request resolves: the failure goes to Sentry, not to an unhandled rejection.
    await warmNativeSymbols(["mail"], 24, "#303030");
    expect(env.native.reported).toEqual([failure]);
    expect(nativeSymbolOf("mail", 24, "#303030").android).toBeNull();
    env.native.draw = (symbol) => Promise.resolve({ uri: symbol });
    await warmNativeSymbols(["mail"], 24, "#303030");
    expect(env.native.drawn).toHaveLength(2);
    expect(nativeSymbolOf("mail", 24, "#303030").android).toEqual({
      uri: "mail",
    });
  });
});

test("on iOS a symbol is its SF Symbol, with nothing drawn; a colour that is not a plain value is never drawn", async () => {
  await on("ios", async () => {
    await warmNativeSymbols(
      BAR_SYMBOLS,
      env.theme.size.icon.button.glyph,
      "#101010",
    );
    expect(env.native.drawn).toEqual([]);
    expect(nativeSymbolOf("compose", 24, "#101010")).toEqual({
      ios: "square.and.pencil",
      android: null,
    });
  });
  await on("android", async () => {
    await warmNativeSymbols(["info"], 24, { semantic: ["label"] } as never);
    expect(env.native.drawn).toEqual([]);
  });
});

test("the bar symbols are names of the icon table, at Material 3's 24 dp", () => {
  for (const name of BAR_SYMBOLS) expect(ICONS).toHaveProperty(name);
  expect(new Set(BAR_SYMBOLS).size).toBe(BAR_SYMBOLS.length);
  expect(ANDROID_SIZES.icon.button.glyph).toBe(24);
});
