import { expect, test } from "bun:test";
import {
  concentric,
  cornerStyle,
  corners,
  innerCorners,
} from "../../../packages/client/messenger/src/ui/theme/radius";
import {
  ANDROID_TYPE,
  IOS_RAMP,
  IOS_TYPE,
} from "../../../packages/client/messenger/src/ui/theme/scale";
import {
  AVATAR_TINTS,
  NETWORK_TOKEN,
  ROLE_TOKEN,
  TOKENS,
  type IosSource,
  type Scheme,
  type TokenName,
} from "../../../packages/client/messenger/src/ui/theme/tokens";
import { env, realUseTheme, themeOf, type ThemeKind } from "./ui.support";

const KINDS: ThemeKind[] = ["ios", "ios-dark", "android", "android-dark"];
const SCHEMES: Scheme[] = ["light", "dark"];
const PLATFORMS = ["ios", "android"] as const;
const NAMES = Object.keys(TOKENS) as TokenName[];

// WCAG contrast of a text colour on a background. A translucent colour is laid
// over what is under it, as the screen draws it. The values are the ones the
// tokens are drawn from; an iOS system colour carries the value the system
// draws for it, so iOS and Android are held to the same pairs.
type Rgba = [number, number, number, number];

function parse(color: string): Rgba {
  const hex = /^#([0-9a-f]{6})$/iu.exec(color);
  if (hex?.[1] !== undefined) {
    const value = Number.parseInt(hex[1], 16);
    return [value >> 16, (value >> 8) & 0xff, value & 0xff, 1];
  }
  const parts = /^rgba\((\d+),(\d+),(\d+),([\d.]+)\)$/u.exec(color);
  if (parts === null) throw new Error(`Cannot read ${color}`);
  return [
    Number(parts[1]),
    Number(parts[2]),
    Number(parts[3]),
    Number(parts[4]),
  ];
}

function over(top: r<Rgba>, under: r<Rgba>): Rgba {
  const [red, green, blue, alpha] = top;
  return [
    red * alpha + under[0] * (1 - alpha),
    green * alpha + under[1] * (1 - alpha),
    blue * alpha + under[2] * (1 - alpha),
    1,
  ];
}

function luminance([red, green, blue]: r<Rgba>): number {
  const linear = (channel: number) => {
    const unit = channel / 255;
    return unit <= 0.03928 ? unit / 12.92 : ((unit + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(red) + 0.7152 * linear(green) + 0.0722 * linear(blue);
}

type Platform = (typeof PLATFORMS)[number];

function drawn(platform: Platform, scheme: Scheme, name: TokenName): Rgba {
  return parse(TOKENS[name][platform][scheme]);
}

/** A background as an opaque colour: a translucent fill is laid over the page. */
function surface(platform: Platform, scheme: Scheme, name: TokenName): Rgba {
  return over(
    drawn(platform, scheme, name),
    drawn(platform, scheme, "background"),
  );
}

function contrast(foreground: r<Rgba>, background: r<Rgba>): number {
  const laid = over(foreground, background);
  const [light, dark] = [luminance(laid), luminance(background)].sort(
    (a: number, b: number) => b - a,
  );
  return ((light ?? 0) + 0.05) / ((dark ?? 0) + 0.05);
}

const TEXT_MIN = 4.5;
const GRAPHIC_MIN = 3;

/** Every surface text sits on. */
const SURFACES: TokenName[] = [
  "background",
  "backgroundList",
  "card",
  "popover",
  "floating",
  "muted",
];
const PAIRS: [TokenName, TokenName[], number][] = [
  ["foreground", SURFACES, TEXT_MIN],
  ["mutedForeground", SURFACES, TEXT_MIN],
  ["primary", [...SURFACES, "accent", "bubbleIn"], TEXT_MIN],
  ["destructive", [...SURFACES, "bubbleIn"], TEXT_MIN],
  ["failure", [...SURFACES, "bubbleIn"], TEXT_MIN],
  ["offline", [...SURFACES, "bubbleIn"], TEXT_MIN],
  ["primaryForeground", ["primary"], TEXT_MIN],
  ["accentForeground", ["accent"], TEXT_MIN],
  ["secondaryForeground", ["secondary"], TEXT_MIN],
  ["bubbleInForeground", ["bubbleIn"], TEXT_MIN],
  ["bubbleOutForeground", ["bubbleOut"], TEXT_MIN],
  // A glyph is graphics, held to 3:1.
  ["destructive", ["destructiveWash"], GRAPHIC_MIN],
  ["mutedForeground", ["photoPlaceholder"], GRAPHIC_MIN],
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
  expect(themeOf("ios-dark").colors).toBe(themeOf("ios").colors);
  expect(themeOf("ios-dark").tokens).toBe(themeOf("ios").tokens);
  // An Android colour is picked with the scheme.
  expect(themeOf("android-dark").tokens).not.toBe(themeOf("android").tokens);
  expect(themeOf("android").tokens.background).toBe("#F5FAFB");
  expect(themeOf("android-dark").tokens.background).toBe("#0E1415");
  // Nothing about transparency, glass or the old flags is left on the theme.
  expect(Object.keys(themeOf("ios")).sort()).toEqual(
    [
      "avatarTints",
      "colors",
      "platform",
      "radius",
      "ramp",
      "scheme",
      "seed",
      "size",
      "space",
      "tokens",
      "type",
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

test("the design system has the shadcn tokens and the app's, each with a light and a dark value on both platforms", () => {
  for (const name of [
    "background",
    "foreground",
    "card",
    "muted",
    "mutedForeground",
    "primary",
    "primaryForeground",
    "accent",
    "accentForeground",
    "destructive",
    "border",
    "ring",
    "bubbleIn",
    "bubbleInForeground",
    "bubbleOut",
    "bubbleOutForeground",
    "failure",
    "offline",
    "networkWhatsapp",
    "networkInstagram",
    "networkMessenger",
    "photoPlaceholder",
    "mediaScrim",
  ] as const)
    expect(NAMES).toContain(name);
  for (const name of NAMES)
    for (const platform of PLATFORMS)
      for (const scheme of SCHEMES)
        expect(typeof TOKENS[name][platform][scheme]).toBe("string");
  expect(AVATAR_TINTS).toHaveLength(6);
  for (const tint of AVATAR_TINTS)
    for (const scheme of SCHEMES) {
      expect(tint.background.ios[scheme]).toBe(tint.background.android[scheme]);
      expect(tint.text.ios[scheme]).toBe(tint.text.android[scheme]);
    }
});

test("iOS resolves a token to its system colour, and the teal and its fill to a light and a dark value", () => {
  // Compared as what they are, opaque values, not as colour strings.
  const tokens: Record<string, unknown> = themeOf("ios").tokens;
  expect(tokens.foreground).toEqual({ semantic: ["label"] });
  expect(tokens.background).toEqual({ semantic: ["systemGroupedBackground"] });
  expect(tokens.backgroundList).toEqual({ semantic: ["systemBackground"] });
  expect(tokens.card).toEqual({
    semantic: ["secondarySystemGroupedBackground"],
  });
  expect(tokens.muted).toEqual({ semantic: ["tertiarySystemFill"] });
  expect(tokens.border).toEqual({ semantic: ["separator"] });
  expect(tokens.primary).toEqual({
    dynamic: {
      light: "#0B6F78",
      dark: "#4FD1DC",
      highContrastLight: "#00535B",
      highContrastDark: "#8BE8F0",
    },
  });
  expect(tokens.accent).toEqual({
    dynamic: { light: "#DDF0F1", dark: "#12353A" },
  });
  // A colour that is the same in both appearances is a plain colour.
  expect(tokens.networkWhatsapp).toBe("#168A4A");
  expect(tokens.bubbleOut).toBe("#0B6F78");
  for (const name of NAMES) {
    const spec: IosSource = TOKENS[name].ios;
    const value = tokens[name];
    if (spec.system !== undefined)
      expect(value).toEqual({ semantic: [spec.system] });
    else if (spec.light === spec.dark) expect(value).toBe(spec.light);
    else
      expect(value).toEqual({
        dynamic: {
          light: spec.light,
          dark: spec.dark,
          ...(spec.highContrast === undefined
            ? {}
            : {
                highContrastLight: spec.highContrast.light,
                highContrastDark: spec.highContrast.dark,
              }),
        },
      });
  }
});

/** The text colours that have an Increase Contrast value; a system colour adapts by itself. */
const INCREASED = [
  "primary",
  "mutedForeground",
  "destructive",
  "failure",
  "offline",
] as const;

test("Increase Contrast darkens (in light) or lightens (in dark) the text colours that are not system colours, to 7:1 on the main surfaces and 4.5:1 on all", () => {
  const MAIN: TokenName[] = [
    "background",
    "backgroundList",
    "card",
    "popover",
    "bubbleIn",
  ];
  expect(TOKENS.ring.ios.highContrast).toEqual(TOKENS.primary.ios.highContrast);
  for (const name of INCREASED) {
    const spec: IosSource = TOKENS[name].ios;
    expect(spec.highContrast).toBeDefined();
    for (const scheme of SCHEMES) {
      const increased = parse(spec.highContrast![scheme]);
      const normal = drawn("ios", scheme, name);
      for (const background of [...SURFACES, "bubbleIn" as const]) {
        const surfaceColour = surface("ios", scheme, background);
        expect(contrast(increased, surfaceColour)).toBeGreaterThanOrEqual(
          TEXT_MIN,
        );
        // It never reads worse than the colour it replaces.
        expect(contrast(increased, surfaceColour)).toBeGreaterThanOrEqual(
          contrast(normal, surfaceColour),
        );
        if (MAIN.includes(background))
          expect(contrast(increased, surfaceColour)).toBeGreaterThanOrEqual(7);
      }
    }
  }
  // The tint also reads on its own fill.
  const tint: IosSource = TOKENS.primary.ios;
  for (const scheme of SCHEMES)
    expect(
      contrast(
        parse(tint.highContrast![scheme]),
        surface("ios", scheme, "accent"),
      ),
    ).toBeGreaterThanOrEqual(TEXT_MIN);
});

test("Android resolves a token to its Material 3 light or dark value, seeded from the teal", () => {
  const light = themeOf("android").tokens;
  const dark = themeOf("android-dark").tokens;
  expect([light.primary, dark.primary]).toEqual(["#006971", "#4FD8E3"]);
  expect([light.foreground, dark.foreground]).toEqual(["#171D1E", "#DEE3E5"]);
  expect([light.card, dark.card]).toEqual(["#EFF5F6", "#171D1E"]);
  expect([light.accent, dark.accent]).toEqual(["#9EF0F8", "#004F56"]);
  for (const name of NAMES) {
    expect(light[name]).toBe(TOKENS[name].android.light);
    expect(dark[name]).toBe(TOKENS[name].android.dark);
  }
  // A Host seeds its palette from the teal on Android and the tint on iOS.
  expect(themeOf("android").seed).toBe("#006971");
  expect(themeOf("android-dark").seed).toBe("#006971");
  expect(themeOf("ios").seed).toBe(themeOf("ios").tokens.primary);
});

test("each old colour role resolves to a token, in every platform and appearance", () => {
  for (const kind of KINDS) {
    const theme = themeOf(kind);
    for (const [role, token] of Object.entries(ROLE_TOKEN))
      expect(theme.colors[role as keyof typeof ROLE_TOKEN]).toBe(
        theme.tokens[token],
      );
    for (const [network, token] of Object.entries(NETWORK_TOKEN))
      expect(theme.colors.network[network as keyof typeof NETWORK_TOKEN]).toBe(
        theme.tokens[token],
      );
  }
  // A wash is a token of its own, not a colour mixed with alpha.
  expect(ROLE_TOKEN.tintContainer).toBe("accent");
  expect(NAMES).toContain("destructiveWash");
  expect(NAMES).toContain("primaryGlass");
});

/** The pairs that miss their minimum on a platform and appearance, as text. */
function failures(platform: Platform, scheme: Scheme): string[] {
  const missed: string[] = [];
  for (const [foreground, backgrounds, minimum] of PAIRS)
    for (const background of backgrounds) {
      const ratio = contrast(
        drawn(platform, scheme, foreground),
        surface(platform, scheme, background),
      );
      if (ratio < minimum)
        missed.push(
          `${foreground} on ${background} is ${ratio.toFixed(2)}:1, under ${String(minimum)}:1`,
        );
    }
  return missed;
}

test("every text and glyph pair meets 4.5:1 and 3:1 on Android and on what iOS draws, in light and in dark", () => {
  for (const platform of PLATFORMS)
    for (const scheme of SCHEMES)
      expect({ platform, scheme, missed: failures(platform, scheme) }).toEqual({
        platform,
        scheme,
        missed: [],
      });
});

test("what a bubble holds reads on it: a sender's name on the incoming bubble, the quote's name on its tint, the time on a photo", () => {
  for (const platform of PLATFORMS)
    for (const scheme of SCHEMES) {
      const bubble = surface(platform, scheme, "bubbleIn");
      for (const tint of AVATAR_TINTS) {
        expect(
          contrast(parse(tint.text[platform][scheme]), bubble),
        ).toBeGreaterThanOrEqual(TEXT_MIN);
        // The initials on their own tint.
        expect(
          contrast(
            parse(tint.text[platform][scheme]),
            parse(tint.background[platform][scheme]),
          ),
        ).toBeGreaterThanOrEqual(TEXT_MIN);
      }
      // The time on a photo is white on the dark pill laid over the placeholder.
      const pill = over(
        drawn(platform, scheme, "mediaScrim"),
        surface(platform, scheme, "photoPlaceholder"),
      );
      expect(contrast([255, 255, 255, 1], pill)).toBeGreaterThanOrEqual(
        TEXT_MIN,
      );
      // A network glyph is graphics: white on the badge fill.
      for (const token of Object.values(NETWORK_TOKEN))
        expect(
          contrast([255, 255, 255, 1], surface(platform, scheme, token)),
        ).toBeGreaterThanOrEqual(GRAPHIC_MIN);
    }
});

test("the iOS dark tint meets 4.5:1 on the dark backgrounds the light teal fails on", () => {
  // #0B6F78 on black is 3.6:1, which is why dark has its own teal.
  expect(contrast(parse("#0B6F78"), parse("#000000"))).toBeLessThan(TEXT_MIN);
  for (const background of [
    "background",
    "backgroundList",
    "card",
    "popover",
  ] as const)
    expect(
      contrast(
        drawn("ios", "dark", "primary"),
        surface("ios", "dark", background),
      ),
    ).toBeGreaterThanOrEqual(TEXT_MIN);
  expect(
    contrast(drawn("ios", "dark", "primary"), drawn("ios", "dark", "accent")),
  ).toBeGreaterThanOrEqual(TEXT_MIN);
  expect(
    contrast(
      drawn("ios", "dark", "primaryForeground"),
      drawn("ios", "dark", "primary"),
    ),
  ).toBeGreaterThanOrEqual(TEXT_MIN);
});

test("iOS text follows a Dynamic Type style per role, Android keeps the Material sizes, and compact roles stop growing sooner", () => {
  const scale = new Set([34, 28, 22, 17, 15, 13, 11]);
  for (const role of Object.values(IOS_TYPE)) {
    expect(scale.has(role.fontSize)).toBe(true);
    expect(role.lineHeight).toBeGreaterThan(role.fontSize);
  }
  expect(IOS_TYPE.largeTitle).toMatchObject({ fontSize: 34, lineHeight: 41 });
  expect(IOS_TYPE.body).toMatchObject({ fontSize: 17, lineHeight: 22 });
  expect(IOS_RAMP).toEqual({
    largeTitle: "largeTitle",
    tab: "title1",
    title: "title2",
    headline: "headline",
    body: "body",
    callout: "subheadline",
    caption: "footnote",
    micro: "caption2",
  });
  expect(themeOf("ios").ramp).toBe(IOS_RAMP);
  expect(themeOf("android").ramp).toEqual({});
  expect(ANDROID_TYPE.body).toMatchObject({ fontSize: 16, lineHeight: 24 });
  for (const type of [IOS_TYPE, ANDROID_TYPE]) {
    expect(type.tab.maxFontSizeMultiplier).toBeLessThan(
      type.body.maxFontSizeMultiplier,
    );
    expect(type.micro.maxFontSizeMultiplier).toBeLessThan(
      type.body.maxFontSizeMultiplier,
    );
  }
});

test("the touch target is 44 pt on iOS and 48 dp on Android", () => {
  expect(themeOf("ios").size.hit).toBe(44);
  expect(themeOf("android").size.hit).toBe(48);
  expect(themeOf("android-dark").size.hit).toBe(48);
});

test("an inset shape's radius is the outer radius minus the inset, never below square", () => {
  expect(concentric(18, 3)).toBe(15);
  expect(concentric(6, 3)).toBe(3);
  expect(concentric(2, 6)).toBe(0);
  expect(themeOf("ios").radius.sheetInner).toBe(18);
  expect(themeOf("ios").radius.inlineCardInner).toBe(14);
  expect(themeOf("android").radius.sheetInner).toBe(16);
});

test("a photo in a bubble keeps concentric corners, and elsewhere stays small", () => {
  const bubble = corners({
    topLeft: 18,
    topRight: 18,
    bottomRight: 18,
    bottomLeft: 6,
  });
  const all = ["topLeft", "topRight", "bottomRight", "bottomLeft"] as const;
  expect(innerCorners(bubble, 3, all, 8)).toEqual({
    topLeft: 15,
    topRight: 15,
    bottomRight: 15,
    bottomLeft: 3,
  });
  // A time pill shares only the photo's bottom-right corner; the others take
  // the small radius, but never more than the photo's own corner.
  const photo = innerCorners(bubble, 3, all, 8);
  expect(innerCorners(photo, 6, ["bottomRight"], 8)).toEqual({
    topLeft: 8,
    topRight: 8,
    bottomRight: 9,
    bottomLeft: 3,
  });
  expect(cornerStyle(corners({ topLeft: 4 }))).toEqual({
    borderTopLeftRadius: 4,
    borderTopRightRadius: 0,
    borderBottomRightRadius: 0,
    borderBottomLeftRadius: 0,
  });
});
