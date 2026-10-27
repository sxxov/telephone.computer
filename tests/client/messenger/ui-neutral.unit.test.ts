import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  contrast,
  drawnSpec,
  GRAPHIC_MIN,
  OLD_TEAL,
  parse,
  PLATFORMS,
  roleLeaves,
  SCHEMES,
  spread,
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
import { COLOR_ROLES } from "../../../packages/client/messenger/src/ui/theme/colors";
import type {
  IosSource,
  TokenSpec,
} from "../../../packages/client/messenger/src/ui/theme/spec";
import {
  AVATAR,
  SPACE_ICON_TINTS,
} from "../../../packages/client/messenger/src/ui/theme/tokens";
import { COLOR_OPTIONS } from "../../../packages/client/messenger/src/features/groups/icon";

// No brand colour (C135): the app's own colours are greys with the neutral
// accent, system components keep the platform's, and colour stays only where
// it carries meaning.

const NativeHost = await load("primitives/NativeHost.tsx", "NativeHost");
const Switch = await load("controls/Switch.tsx", "Switch");

const { status, content } = COLOR_ROLES;
/** The roles whose colour is the point: what failed, what is lost, what is offline, and each network. */
const MEANING: readonly TokenSpec[] = [
  ...Object.values(status),
  content.networkWhatsapp,
  content.networkInstagram,
  content.networkMessenger,
];
const KINDS: ThemeKind[] = ["ios", "ios-dark", "android", "android-dark"];
/** The least a Space icon's container is set from the surface it sits on, so its shape reads (AD1-15). */
const SHAPE_MIN = 1.15;

/** Every colour a role is drawn from: both platforms, both appearances, and an iOS Increase Contrast value. */
function valuesOf(spec: r<TokenSpec>): { platform: Platform; value: string }[] {
  const values = PLATFORMS.flatMap((platform) =>
    SCHEMES.map((scheme) => ({
      platform,
      value: spec[platform][scheme],
    })),
  );
  const high = (spec.ios as IosSource).highContrast;
  return high === undefined
    ? values
    : [
        ...values,
        { platform: "ios" as const, value: high.light },
        { platform: "ios" as const, value: high.dark },
      ];
}

test("no token, avatar or Space icon colour is the old teal or a wash of it", () => {
  const written = JSON.stringify({ COLOR_ROLES, AVATAR, SPACE_ICON_TINTS })
    .toUpperCase()
    .replaceAll(" ", "");
  for (const teal of OLD_TEAL) expect(written).not.toContain(teal);
});

test("every grey the app picks is a pure grey on both platforms (R-2): the roles have no hue except the status colours and the networks", () => {
  for (const [path, spec] of roleLeaves()) {
    if (MEANING.includes(spec)) continue;
    // iOS too: its system greys lean blue (60,60,67; 118,118,128), so the app draws its own.
    for (const { platform, value } of valuesOf(spec))
      expect(spread(parse(value)), `${path} on ${platform}: ${value}`).toBe(0);
  }
  // The monogram and the deprecated tokens are roles, so they are grey too.
  for (const pair of [AVATAR.background, AVATAR.text])
    for (const platform of PLATFORMS)
      for (const scheme of SCHEMES)
        expect(spread(parse(pair[platform][scheme]))).toBe(0);
  // And what carries meaning keeps its hue.
  for (const spec of [
    status.destructive,
    status.failure,
    status.offline,
    content.networkWhatsapp,
    content.networkInstagram,
    content.networkMessenger,
  ])
    for (const platform of PLATFORMS)
      for (const scheme of SCHEMES)
        expect(spread(drawnSpec(platform, scheme, spec))).toBeGreaterThan(40);
  expect(content.networkWhatsapp.ios.light).toBe("#168A4A");
  expect(content.networkInstagram.ios.light).toBe("#C1356F");
  expect(content.networkMessenger.ios.light).toBe("#0A6CF0");
});

test("iOS keeps none of the system's tinted greys: the only system colours the app names are the label, already black and white, and the red of its own menus and alerts", () => {
  const system = roleLeaves()
    .filter(([, spec]) => (spec.ios as IosSource).system !== undefined)
    .map(([path, spec]) => [path, (spec.ios as IosSource).system]);
  // The filled destructive control is the red the system's menus and alerts draw (AD0-4): a hue, not a grey.
  expect(system).toEqual([
    ["text.primary", "label"],
    ["status.destructiveFill", "systemRed"],
  ]);
  expect(COLOR_ROLES.status.destructiveFill.ios).toMatchObject({
    light: "#FF3B30",
    dark: "#FF453A",
  });
  expect(COLOR_ROLES.text.primary.ios).toMatchObject({
    light: "#000000",
    dark: "#FFFFFF",
  });
});

test("the accent is near-black on white and near-white on black, with white or near-black on it", () => {
  for (const platform of PLATFORMS) {
    expect(COLOR_ROLES.accent.fill[platform].light).toBe("#171717");
    expect(COLOR_ROLES.accent.fill[platform].dark).toBe("#EDEDED");
    expect(COLOR_ROLES.text.onAccent[platform].light).toBe("#FFFFFF");
    expect(COLOR_ROLES.text.onAccent[platform].dark).toBe("#0A0A0A");
  }
  // The quiet inset fill is never the accent itself, on either platform.
  for (const platform of PLATFORMS)
    for (const scheme of SCHEMES)
      expect(COLOR_ROLES.surface.screen.inset[platform][scheme]).not.toBe(
        COLOR_ROLES.accent.fill[platform][scheme],
      );
  // Android has no wallpaper colour: its scheme is the fixed greys, both appearances.
  expect(themeOf("android").color.surface.screen.base).toBe(
    COLOR_ROLES.surface.screen.base.android.light,
  );
  expect(themeOf("android-dark").color.surface.screen.base).toBe(
    COLOR_ROLES.surface.screen.base.android.dark,
  );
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
    else expect(host?.props.seedColor).toBe(env.theme.color.accent.fill);
    expect(host?.props.colorScheme).toBe(env.theme.scheme);
  }
  // The theme's seed is the accent on both platforms.
  for (const kind of KINDS)
    expect(themeOf(kind).seed).toBe(themeOf(kind).color.accent.fill);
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
      expect(tint.background).not.toEqual(theme.color.accent.fill);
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
          contrast(drawnSpec(platform, scheme, COLOR_ROLES.text.primary), fill),
        ).toBeGreaterThanOrEqual(GRAPHIC_MIN);
        // The container reads as a shape on the page and on a raised group, in both appearances (AD1-15).
        for (const surface of [
          COLOR_ROLES.surface.screen.base,
          COLOR_ROLES.surface.screen.raised,
        ])
          expect(
            contrast(fill, drawnSpec(platform, scheme, surface)),
            `${platform} ${scheme}`,
          ).toBeGreaterThanOrEqual(SHAPE_MIN);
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
        contrast(
          text,
          drawnSpec(platform, scheme, COLOR_ROLES.surface.screen.base),
        ),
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
    const seed = env.theme.color.accent.fill;
    const toggle = nodes(
      draw(Switch, {
        accessibilityLabel: "a",
        value: false,
        onChange: () => undefined,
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
