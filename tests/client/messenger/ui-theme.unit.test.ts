import { expect, test } from "bun:test";
import { COLOR_ROLES } from "../../../packages/client/messenger/src/ui/theme/colors";
import type {
  IosSource,
  Scheme,
  TokenSpec,
} from "../../../packages/client/messenger/src/ui/theme/spec";
import {
  AVATAR,
  SPACE_ICON_TINTS,
} from "../../../packages/client/messenger/src/ui/theme/tokens";
import {
  at,
  contrast,
  drawnSpec,
  GRAPHIC_MIN,
  laid,
  over,
  parse,
  PLATFORMS,
  roleLeaves,
  SCHEMES,
  TEXT_MIN,
  type Platform,
} from "./ui-colour.support";
import { env, load, realUseTheme, themeOf, type ThemeKind } from "./ui.support";

// Theme v2 (ui-library.md §5.5): semantic colour roles resolved per platform
// and appearance, and every pair of text and surface meeting ui.md 1.9's
// contrast.

const networkFill = (await load(
  "theme/theme.ts",
  "networkFill",
)) as unknown as (
  theme: unknown,
  network: keyof typeof NETWORK_ROLE,
) => unknown;

/** The content role of each source network's badge. */
const NETWORK_ROLE = {
  whatsapp: "networkWhatsapp",
  instagram: "networkInstagram",
  facebook_messenger: "networkMessenger",
} as const;

const KINDS: ThemeKind[] = ["ios", "ios-dark", "android", "android-dark"];
const LEAVES = roleLeaves();
const { surface, text, accent, status, state, scrim, content } = COLOR_ROLES;

/** The ladder's surfaces, in both contexts: every surface text sits on. */
const SURFACES: readonly [string, TokenSpec][] = [
  ["plain", surface.plain],
  ["screen.base", surface.screen.base],
  ["screen.raised", surface.screen.raised],
  ["screen.inset", surface.screen.inset],
  ["modal.base", surface.modal.base],
  ["modal.raised", surface.modal.raised],
  ["modal.inset", surface.modal.inset],
];

/** A role read at its drawn value, laid over the screen's raised surface when it is translucent. */
const opaque = (platform: Platform, scheme: Scheme, spec: r<TokenSpec>) =>
  laid(platform, scheme, spec, surface.screen.raised);

/** Text on every surface (4.5:1), and the pairs a control or a bubble draws. */
const PAIRS: readonly (readonly [
  string,
  TokenSpec,
  readonly (readonly [string, TokenSpec])[],
  number,
])[] = [
  ["text.primary", text.primary, SURFACES, TEXT_MIN],
  ["text.secondary", text.secondary, SURFACES, TEXT_MIN],
  // The accent as a link or a selection mark.
  ["accent.fill", accent.fill, SURFACES, TEXT_MIN],
  ["status.destructive", status.destructive, SURFACES, TEXT_MIN],
  ["status.failure", status.failure, SURFACES, TEXT_MIN],
  ["status.offline", status.offline, SURFACES, TEXT_MIN],
  ["text.onAccent", text.onAccent, [["accent.fill", accent.fill]], TEXT_MIN],
  // A filled destructive control's label: 4.5:1 on iOS in both appearances (white on the deep red, AD4-7) and in light on Android; M3's onError pairing on Android in dark is 3:1 (AD0-4).
  [
    "text.onDestructive",
    text.onDestructive,
    [["status.destructiveFill", status.destructiveFill]],
    TEXT_MIN,
  ],
  // A chosen item and a pressed row keep their text readable.
  [
    "text.primary",
    text.primary,
    [
      ["state.selected", state.selected],
      ["state.pressed", state.pressed],
    ],
    TEXT_MIN,
  ],
  [
    "text.secondary",
    text.secondary,
    [["state.selected", state.selected]],
    TEXT_MIN,
  ],
  // A glyph is graphics, held to 3:1.
  [
    "status.destructive",
    status.destructive,
    [["status.destructiveWash", status.destructiveWash]],
    GRAPHIC_MIN,
  ],
  [
    "text.secondary",
    text.secondary,
    [["content.photoPlaceholder", content.photoPlaceholder]],
    GRAPHIC_MIN,
  ],
];

test("each platform and appearance picks its own theme, and iOS colours are one set for both appearances", () => {
  for (const [kind, platform, scheme] of [
    ["ios", "ios", "light"],
    ["ios-dark", "ios", "dark"],
    ["android", "android", "light"],
    ["android-dark", "android", "dark"],
  ] as const)
    expect([themeOf(kind).platform, themeOf(kind).scheme]).toEqual([
      platform,
      scheme,
    ]);
  // A theme is made once, so a component can depend on it.
  expect(themeOf("ios")).toBe(themeOf("ios"));
  // An iOS colour adapts to the appearance itself: both appearances share it.
  expect(themeOf("ios-dark").color).toBe(themeOf("ios").color);
  // An Android colour is picked with the scheme.
  expect(themeOf("android-dark").color).not.toBe(themeOf("android").color);
  // The roles, and nothing else: theme v1's names are gone.
  expect(Object.keys(themeOf("ios")).sort()).toEqual(
    [
      "platform",
      "scheme",
      "color",
      "textStyle",
      "spacing",
      "layout",
      "radius",
      "size",
      "motion",
      "skeleton",
      "state",
      "font",
      "seed",
      "avatar",
      "spaceIconTints",
    ].sort(),
  );
});

test("the theme follows the system appearance: light until the system says dark, and the platform's own colours", () => {
  env.system.os = "ios";
  for (const [scheme, expected] of [
    ["light", "light"],
    ["dark", "dark"],
    [null, "light"],
    [undefined, "light"],
  ] as const) {
    env.system.scheme = scheme;
    expect(realUseTheme()).toBe(
      themeOf(expected === "dark" ? "ios-dark" : "ios"),
    );
  }
  env.system.os = "android";
  env.system.scheme = "dark";
  expect(realUseTheme()).toBe(themeOf("android-dark"));
  env.system.scheme = "light";
  expect(realUseTheme()).toBe(themeOf("android"));
  env.system.os = "ios";
});

test("the colour roles are the RFC's groups, each with a light and a dark value on both platforms", () => {
  expect(Object.keys(COLOR_ROLES).sort()).toEqual(
    [
      "surface",
      "text",
      "accent",
      "status",
      "line",
      "state",
      "scrim",
      "content",
      "skeleton",
      "inverse",
    ].sort(),
  );
  expect(Object.keys(surface).sort()).toEqual([
    "bar",
    "conversation",
    "floating",
    "modal",
    "onInset",
    "plain",
    "screen",
  ]);
  for (const context of [surface.screen, surface.modal])
    expect(Object.keys(context).sort()).toEqual(["base", "inset", "raised"]);
  expect(Object.keys(scrim).sort()).toEqual(["media", "modal", "sample"]);
  for (const [, spec] of LEAVES)
    for (const platform of PLATFORMS)
      for (const scheme of SCHEMES)
        expect(typeof spec[platform][scheme]).toBe("string");
});

test("iOS draws its label as the system colour and every other role as its own pair, with Increase Contrast where it has one", () => {
  // Compared as what they are, opaque values, not as colour strings.
  const { color } = themeOf("ios");
  expect<unknown>(color.text.primary).toEqual({ semantic: ["label"] });
  expect<unknown>(color.surface.screen.base).toEqual({
    dynamic: { light: "#F2F2F2", dark: "#000000" },
  });
  expect<unknown>(color.accent.fill).toEqual({
    dynamic: { light: "#171717", dark: "#EDEDED" },
  });
  // A colour that is the same in both appearances is a plain colour.
  expect(color.content.networkWhatsapp).toBe("#168A4A");
  for (const [path, spec] of LEAVES) {
    const source: IosSource = spec.ios;
    const value = at(color, path);
    if (source.system !== undefined)
      expect(value).toEqual({ semantic: [source.system] });
    else if (source.light === source.dark) expect(value).toBe(source.light);
    else
      expect(value).toEqual({
        dynamic: {
          light: source.light,
          dark: source.dark,
          ...(source.highContrast === undefined
            ? {}
            : {
                highContrastLight: source.highContrast.light,
                highContrastDark: source.highContrast.dark,
              }),
        },
      });
  }
});

test("Android resolves a role to its monochrome Material 3 light or dark value", () => {
  for (const [path, spec] of LEAVES) {
    expect(at(themeOf("android").color, path)).toBe(spec.android.light);
    expect(at(themeOf("android-dark").color, path)).toBe(spec.android.dark);
  }
  expect(themeOf("android").seed).toBe("#171717");
  expect(themeOf("android-dark").seed).toBe("#EDEDED");
});

test("a source network's badge fill is a role, in every platform and appearance", () => {
  for (const kind of KINDS) {
    const theme = themeOf(kind);
    for (const [network, role] of Object.entries(NETWORK_ROLE))
      expect(networkFill(theme, network as keyof typeof NETWORK_ROLE)).toBe(
        theme.color.content[role],
      );
  }
});

/** The pairs that miss their minimum on a platform and appearance, as text. */
function failures(platform: Platform, scheme: Scheme): string[] {
  const missed: string[] = [];
  for (const [name, foreground, backgrounds, minimum] of PAIRS)
    for (const [backgroundName, background] of backgrounds) {
      const ratio = contrast(
        drawnSpec(platform, scheme, foreground),
        opaque(platform, scheme, background),
      );
      if (ratio < minimum)
        missed.push(
          `${name} on ${backgroundName} is ${ratio.toFixed(2)}:1, under ${String(minimum)}:1`,
        );
    }
  return missed;
}

test("every text and glyph pair meets 4.5:1 and 3:1 on every surface of the ladder, in both contexts, on both platforms, light and dark", () => {
  for (const platform of PLATFORMS)
    for (const scheme of SCHEMES)
      expect({ platform, scheme, missed: failures(platform, scheme) }).toEqual({
        platform,
        scheme,
        missed: [],
      });
});

/** The iOS text roles that are not system colours, which Increase Contrast strengthens. */
const INCREASED = [
  text.secondary,
  status.destructive,
  status.failure,
  status.offline,
] as const;

test("Increase Contrast darkens (in light) or lightens (in dark) the text roles that are not system colours, to 7:1 on the pages and their raised content and 4.5:1 on all", () => {
  const MAIN = [
    surface.plain,
    surface.screen.base,
    surface.screen.raised,
    surface.modal.base,
  ];
  // The accent needs none: it is the highest-contrast colour on the page already.
  expect(accent.fill.ios.highContrast).toBeUndefined();
  for (const spec of INCREASED) {
    const source: IosSource = spec.ios;
    expect(source.highContrast).toBeDefined();
    for (const scheme of SCHEMES) {
      const increased = parse(source.highContrast![scheme]);
      const normal = drawnSpec("ios", scheme, spec);
      for (const [, background] of SURFACES) {
        const under = opaque("ios", scheme, background);
        expect(contrast(increased, under)).toBeGreaterThanOrEqual(TEXT_MIN);
        // It never reads worse than the colour it replaces.
        expect(contrast(increased, under)).toBeGreaterThanOrEqual(
          contrast(normal, under),
        );
        if (MAIN.includes(background))
          expect(contrast(increased, under)).toBeGreaterThanOrEqual(7);
      }
    }
  }
});

test("what a bubble and an avatar hold reads on them: a sender's name on the incoming bubble, initials on their grey, the time on a photo, a network glyph", () => {
  for (const platform of PLATFORMS)
    for (const scheme of SCHEMES) {
      const bubble = drawnSpec(platform, scheme, surface.screen.raised);
      const initials = parse(AVATAR.text[platform][scheme]);
      expect(contrast(initials, bubble)).toBeGreaterThanOrEqual(TEXT_MIN);
      expect(
        contrast(initials, parse(AVATAR.background[platform][scheme])),
      ).toBeGreaterThanOrEqual(TEXT_MIN);
      // The time on a photo is white on the dark pill laid over the placeholder.
      const pill = over(
        drawnSpec(platform, scheme, scrim.media),
        drawnSpec(platform, scheme, content.photoPlaceholder),
      );
      expect(
        contrast(drawnSpec(platform, scheme, text.onMedia), pill),
      ).toBeGreaterThanOrEqual(TEXT_MIN);
      // A network glyph is graphics: white on the badge fill.
      for (const fill of [
        content.networkWhatsapp,
        content.networkInstagram,
        content.networkMessenger,
      ])
        expect(
          contrast(
            drawnSpec(platform, scheme, text.onMedia),
            drawnSpec(platform, scheme, fill),
          ),
        ).toBeGreaterThanOrEqual(GRAPHIC_MIN);
    }
  // The monogram and the Space icon colours are one pair on both platforms.
  expect(SPACE_ICON_TINTS).toHaveLength(6);
  for (const tint of [AVATAR, ...SPACE_ICON_TINTS])
    for (const scheme of SCHEMES) {
      expect(tint.background.ios[scheme]).toBe(tint.background.android[scheme]);
      expect(tint.text.ios[scheme]).toBe(tint.text.android[scheme]);
    }
});

test("iOS draws one red hue per appearance at two depths by job: the destructive words and glyphs, and the deeper fill under the white label every iOS filled red carries; Android keeps M3's error pairing (AD3-4, AD4-7)", () => {
  expect(status.failure.ios).toEqual(status.destructive.ios);
  // Light: one deep red serves the words and the fill.
  expect(status.destructiveFill.ios.light).toEqual(
    status.destructive.ios.light,
  );
  // Dark: the light red stays the words' and glyphs'; the fill is the same hue deeper, under white.
  expect(status.destructive.ios.dark).toBe("#FF7870");
  expect(status.destructiveFill.ios.dark).toBe("#D63B33");
  expect(text.onDestructive.ios).toEqual({ light: "#FFFFFF", dark: "#FFFFFF" });
  for (const scheme of SCHEMES) {
    const label = drawnSpec("ios", scheme, text.onDestructive);
    const fill = drawnSpec("ios", scheme, status.destructiveFill);
    expect(contrast(label, fill)).toBeGreaterThanOrEqual(TEXT_MIN);
  }
  // Android: the error colour of words and fill, the accent's ink on it.
  expect(status.destructiveFill.android).toEqual(status.destructive.android);
  expect(text.onDestructive.android).toEqual(text.onAccent.android);
});
