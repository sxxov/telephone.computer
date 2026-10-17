import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  contrast,
  drawn,
  GRAPHIC_MIN,
  OLD_TEAL,
  parse,
  PLATFORMS,
  SCHEMES,
  spread,
  surface,
  TEXT_MIN,
  type Platform,
} from "./ui-colour.support";
import {
  createElement,
  draw,
  env,
  load,
  nodes,
  themeOf,
  useThemeKind,
  type ThemeKind,
} from "./ui.support";
import {
  AVATAR,
  SPACE_ICON_TINTS,
  TOKENS,
  type IosSource,
  type TokenName,
} from "../../../packages/client/messenger/src/ui/theme/tokens";
import { COLOR_OPTIONS } from "../../../packages/client/messenger/src/features/groups/icon";

// No brand colour (C135): the app's own colours are greys with the neutral
// accent, system components keep the platform's, and colour stays only where
// it carries meaning.

const NativeHost = await load("components/NativeHost.tsx", "NativeHost");
const ToggleRow = await load("components/ToggleRow.tsx", "ToggleRow");

const NAMES = Object.keys(TOKENS) as TokenName[];
/** The tokens whose colour is the point: what failed, what is lost, what is offline, and each network. */
const MEANING: TokenName[] = [
  "destructive",
  "destructiveWash",
  "failure",
  "offline",
  "networkWhatsapp",
  "networkInstagram",
  "networkMessenger",
];
const KINDS: ThemeKind[] = ["ios", "ios-dark", "android", "android-dark"];

/** Every colour a token is drawn from: both platforms, both appearances, and an iOS Increase Contrast value. */
function valuesOf(name: TokenName): { platform: Platform; value: string }[] {
  const values = PLATFORMS.flatMap((platform) =>
    SCHEMES.map((scheme) => ({
      platform,
      value: TOKENS[name][platform][scheme],
    })),
  );
  const high = (TOKENS[name].ios as IosSource).highContrast;
  return high === undefined
    ? values
    : [
        ...values,
        { platform: "ios" as const, value: high.light },
        { platform: "ios" as const, value: high.dark },
      ];
}

test("no token, avatar or Space icon colour is the old teal or a wash of it", () => {
  const written = JSON.stringify({ TOKENS, AVATAR, SPACE_ICON_TINTS })
    .toUpperCase()
    .replaceAll(" ", "");
  for (const teal of OLD_TEAL) expect(written).not.toContain(teal);
});

test("every colour the app picks is a grey: the tokens have no hue except destructive, failure, offline and the networks", () => {
  for (const name of NAMES) {
    if (MEANING.includes(name)) continue;
    for (const { platform, value } of valuesOf(name)) {
      const channels = spread(parse(value));
      // Android's scheme is exactly grey. An iOS system colour is the system's own, whose greys
      // lean a few steps blue (its secondary label is 60,60,67); the teal was over 100 apart.
      expect(channels, `${name} on ${platform}: ${value}`).toBeLessThanOrEqual(
        platform === "android" ? 0 : 12,
      );
    }
  }
  // The monogram is grey too.
  for (const pair of [AVATAR.background, AVATAR.text])
    for (const scheme of SCHEMES)
      expect(spread(parse(pair.ios[scheme]))).toBeLessThanOrEqual(12);
  // And what carries meaning keeps its hue.
  for (const name of [
    "destructive",
    "failure",
    "offline",
    "networkWhatsapp",
    "networkInstagram",
    "networkMessenger",
  ] as const)
    for (const platform of PLATFORMS)
      for (const scheme of SCHEMES)
        expect(spread(drawn(platform, scheme, name))).toBeGreaterThan(40);
  expect(TOKENS.networkWhatsapp.ios.light).toBe("#168A4A");
  expect(TOKENS.networkInstagram.ios.light).toBe("#C1356F");
  expect(TOKENS.networkMessenger.ios.light).toBe("#0A6CF0");
});

test("the accent is near-black on white and near-white on black, and primary, ring and the outgoing bubble are all it", () => {
  for (const platform of PLATFORMS) {
    expect(TOKENS.primary[platform].light).toBe("#171717");
    expect(TOKENS.primary[platform].dark).toBe("#EDEDED");
    expect(TOKENS.primaryForeground[platform].light).toBe("#FFFFFF");
    expect(TOKENS.primaryForeground[platform].dark).toBe("#0A0A0A");
    for (const [token, base] of [
      ["ring", "primary"],
      ["bubbleOut", "primary"],
      ["bubbleOutForeground", "primaryForeground"],
    ] as const)
      expect(TOKENS[token][platform]).toEqual(TOKENS[base][platform]);
    // The glass washes are the accent at 88% and 14%.
    for (const scheme of SCHEMES) {
      const accent = drawn(platform, scheme, "primary");
      for (const [wash, alpha] of [
        ["primaryGlass", 0.88],
        ["primaryGlassSoft", 0.14],
      ] as const) {
        const colour = drawn(platform, scheme, wash);
        expect(colour.slice(0, 3)).toEqual(accent.slice(0, 3));
        expect(colour[3]).toBe(alpha);
      }
    }
  }
  // The accent and secondary fills are neutral fills: the system's quiet fill on iOS, neutral
  // containers on Android, never the accent itself.
  expect((TOKENS.accent.ios as IosSource).system).toBe("tertiarySystemFill");
  expect((TOKENS.secondary.ios as IosSource).system).toBe("tertiarySystemFill");
  for (const scheme of SCHEMES) {
    expect(TOKENS.accent.android[scheme]).not.toBe(
      TOKENS.primary.android[scheme],
    );
    expect(TOKENS.secondary.android[scheme]).not.toBe(
      TOKENS.primary.android[scheme],
    );
  }
  // Android has no wallpaper colour: its scheme is the fixed greys, both appearances.
  expect(themeOf("android").tokens.background).toBe("#FAFAFA");
  expect(themeOf("android-dark").tokens.background).toBe("#0A0A0A");
});

test("a native host sets no tint on iOS, so system controls keep their own colours, and seeds Android's palette from the accent, not the wallpaper", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const ios = kind.startsWith("ios");
    const host = nodes(
      draw(NativeHost, { children: createElement("View", {}) }),
      ios ? "SwiftHost" : "ComposeHost",
    )[0];
    if (ios) expect(host?.props).not.toHaveProperty("seedColor");
    else expect(host?.props.seedColor).toBe(env.theme.tokens.primary);
    expect(host?.props.colorScheme).toBe(env.theme.scheme);
  }
  // The theme's seed is the accent on both platforms.
  for (const kind of KINDS)
    expect(themeOf(kind).seed).toBe(themeOf(kind).tokens.primary);
});

test("the Space icon colours are their own palette: six hues in the contract's order, none of them the avatar's grey or the accent", () => {
  expect(SPACE_ICON_TINTS).toHaveLength(6);
  expect(COLOR_OPTIONS.map((option) => option.tone)).toEqual([
    0, 1, 2, 3, 4, 5,
  ]);
  for (const kind of KINDS) {
    const theme = themeOf(kind);
    expect(theme.spaceIconTints).toHaveLength(6);
    const texts = theme.spaceIconTints.map((tint) => JSON.stringify(tint.text));
    expect(new Set(texts).size).toBe(6);
    for (const tint of theme.spaceIconTints) {
      expect(tint.background).not.toEqual(theme.avatar.background);
      expect(tint.background).not.toEqual(theme.tokens.primary);
    }
  }
  for (const platform of PLATFORMS)
    for (const scheme of SCHEMES) {
      const avatar = parse(AVATAR.background[platform][scheme]);
      for (const tint of SPACE_ICON_TINTS) {
        const text = parse(tint.text[platform][scheme]);
        const fill = parse(tint.background[platform][scheme]);
        // They keep their hues: a person's choice of colour is content.
        expect(spread(text)).toBeGreaterThan(40);
        expect(fill).not.toEqual(avatar);
        // Initials or a name in the tint's text read on its fill (4.5:1), and the glyph the
        // tile draws in the label colour reads on it (3:1).
        expect(contrast(text, fill)).toBeGreaterThanOrEqual(TEXT_MIN);
        expect(
          contrast(drawn(platform, scheme, "foreground"), fill),
        ).toBeGreaterThanOrEqual(GRAPHIC_MIN);
      }
    }
});

test("the neutral monogram's initials read on its grey and on the page, in both appearances on both platforms", () => {
  for (const platform of PLATFORMS)
    for (const scheme of SCHEMES) {
      const text = parse(AVATAR.text[platform][scheme]);
      expect(
        contrast(text, parse(AVATAR.background[platform][scheme])),
      ).toBeGreaterThanOrEqual(TEXT_MIN);
      expect(
        contrast(text, surface(platform, scheme, "background")),
      ).toBeGreaterThanOrEqual(TEXT_MIN);
    }
  expect(AVATAR.background.ios).toEqual(AVATAR.background.android);
});

const root = fileURLToPath(new URL("../../../", import.meta.url));
const messenger = join(root, "packages/client/messenger");

test("Compose is seeded in monochrome, not the wallpaper's or TonalSpot's colours: the @expo/ui patch is applied and the module builds from source (C135)", () => {
  const rootPackage = JSON.parse(
    readFileSync(join(root, "package.json"), "utf8"),
  ) as { patchedDependencies: Record<string, string> };
  const patchFile = rootPackage.patchedDependencies["@expo/ui@57.0.23"];
  expect(patchFile).toBe("patches/@expo%2Fui@57.0.23.patch");
  const patch = readFileSync(join(root, String(patchFile)), "utf8");
  expect(patch).toContain(
    "+import com.google.android.material.color.utilities.SchemeMonochrome",
  );
  expect(patch).toContain(
    "-import com.google.android.material.color.utilities.SchemeTonalSpot",
  );
  // The installed copy is the patched one: the seeded scheme is Monochrome and nothing builds a TonalSpot.
  const installed = dirname(
    Bun.resolveSync("@expo/ui/package.json", messenger),
  );
  const kotlin = readFileSync(
    join(
      installed,
      "android/src/main/java/expo/modules/ui/colors/MaterialColors.kt",
    ),
    "utf8",
  );
  expect(kotlin).toContain(
    "SchemeMonochrome(Hct.fromInt(seedArgb), isDark, 0.0)",
  );
  expect(kotlin).not.toContain("SchemeTonalSpot(");
  // Android builds the module from this source: its prebuilt AAR still holds TonalSpot, and
  // autolinking uses the AAR unless the project is named here.
  const app = JSON.parse(
    readFileSync(join(messenger, "package.json"), "utf8"),
  ) as { expo: { autolinking: { android: { buildFromSource: string[] } } } };
  expect(app.expo.autolinking.android.buildFromSource).toContain("expo-ui");
});

test("a Compose host always passes a seed, because without one Android 12 and later draw the wallpaper's colours", () => {
  for (const kind of ["android", "android-dark"] as const) {
    useThemeKind(kind);
    const seed = env.theme.tokens.primary;
    const toggle = nodes(
      draw(ToggleRow, {
        label: "a",
        value: false,
        onValueChange: () => undefined,
      }),
      "ComposeHost",
    )[0];
    expect(toggle?.props.seedColor).toBe(seed);
    const native = nodes(
      draw(NativeHost, { children: createElement("View", {}) }),
      "ComposeHost",
    )[0];
    expect(native?.props.seedColor).toBe(seed);
    expect(seed).not.toBeUndefined();
  }
});
