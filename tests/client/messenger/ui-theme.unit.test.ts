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
  AVATAR,
  NETWORK_TOKEN,
  SPACE_ICON_TINTS,
  TOKENS,
  type IosSource,
  type Scheme,
  type TokenName,
} from "../../../packages/client/messenger/src/ui/theme/tokens";
import {
  contrast,
  drawn,
  GRAPHIC_MIN,
  over,
  parse,
  PLATFORMS,
  SCHEMES,
  surface,
  TEXT_MIN,
  type Platform,
} from "./ui-colour.support";
import { env, load, realUseTheme, themeOf, type ThemeKind } from "./ui.support";

const networkFill = (await load(
  "theme/theme.ts",
  "networkFill",
)) as unknown as (
  theme: unknown,
  network: keyof typeof NETWORK_TOKEN,
) => unknown;

const KINDS: ThemeKind[] = ["ios", "ios-dark", "android", "android-dark"];
const NAMES = Object.keys(TOKENS) as TokenName[];

/** Every surface text sits on. */
const SURFACES: TokenName[] = [
  "background",
  "backgroundList",
  "backgroundGrouped",
  "card",
  "cardGrouped",
  "popover",
  "floating",
  "muted",
];
/** Surfaces a control or a bubble sits on: its outline or fill has to tell it apart (3:1). */
const PAGES: TokenName[] = ["background", "backgroundList"];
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
  // Selection rings, an outgoing bubble and the accent's own marks are not text, and tell
  // themselves apart from the page at 3:1 (non-text contrast).
  ["ring", [...SURFACES, "bubbleIn"], GRAPHIC_MIN],
  ["bubbleOut", PAGES, GRAPHIC_MIN],
  ["primary", PAGES, GRAPHIC_MIN],
  // An unchecked switch or checkbox draws its outline in the muted foreground.
  ["mutedForeground", ["muted", "accent"], GRAPHIC_MIN],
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
  expect(themeOf("ios-dark").tokens).toBe(themeOf("ios").tokens);
  // An Android colour is picked with the scheme.
  expect(themeOf("android-dark").tokens).not.toBe(themeOf("android").tokens);
  expect(themeOf("android").tokens.background).toBe("#FAFAFA");
  expect(themeOf("android-dark").tokens.background).toBe("#0A0A0A");
  // Nothing about transparency, glass, colour roles or the old flags is left on the theme: colours are tokens.
  expect(Object.keys(themeOf("ios")).sort()).toEqual(
    [
      "avatar",
      "platform",
      "radius",
      "ramp",
      "scheme",
      "seed",
      "size",
      "space",
      "spaceIconTints",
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
  // The monogram is one pair, the same on both platforms; the Space icon palette is six.
  expect(SPACE_ICON_TINTS).toHaveLength(6);
  for (const tint of [AVATAR, ...SPACE_ICON_TINTS])
    for (const scheme of SCHEMES) {
      expect(tint.background.ios[scheme]).toBe(tint.background.android[scheme]);
      expect(tint.text.ios[scheme]).toBe(tint.text.android[scheme]);
    }
});

test("iOS resolves a token to its system colour, and the neutral accent to a light and a dark value", () => {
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
  // The accent is near-black on white and near-white on black, with no Increase Contrast pair: it is
  // already past 7:1 on every surface.
  expect(tokens.primary).toEqual({
    dynamic: { light: "#171717", dark: "#EDEDED" },
  });
  expect(tokens.primaryForeground).toEqual({
    dynamic: { light: "#FFFFFF", dark: "#0A0A0A" },
  });
  // The accent and secondary fills are the system's quiet fill, as the search capsule is.
  expect(tokens.accent).toEqual({ semantic: ["tertiarySystemFill"] });
  expect(tokens.secondary).toEqual({ semantic: ["tertiarySystemFill"] });
  // A colour that is the same in both appearances is a plain colour.
  expect(tokens.networkWhatsapp).toBe("#168A4A");
  expect(tokens.bubbleOut).toEqual(tokens.primary);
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
  // The accent needs none: it is the highest-contrast colour on the page already.
  expect(TOKENS.primary.ios.highContrast).toBeUndefined();
  expect(TOKENS.ring.ios.highContrast).toBeUndefined();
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
});

test("Android resolves a token to its monochrome Material 3 light or dark value", () => {
  const light = themeOf("android").tokens;
  const dark = themeOf("android-dark").tokens;
  expect([light.primary, dark.primary]).toEqual(["#171717", "#EDEDED"]);
  expect([light.primaryForeground, dark.primaryForeground]).toEqual([
    "#FFFFFF",
    "#0A0A0A",
  ]);
  expect([light.foreground, dark.foreground]).toEqual(["#171717", "#EDEDED"]);
  // List segments are surfaceContainer, set apart from the surface page (ui.md 1.10).
  expect([light.card, dark.card]).toEqual(["#EEEEEE", "#1C1C1C"]);
  expect([light.accent, dark.accent]).toEqual(["#E5E5E5", "#2E2E2E"]);
  // Icon containers and chosen menu items are a step darker than the segments they sit on.
  expect([light.container, dark.container]).toEqual(["#DCDCDC", "#333333"]);
  for (const name of NAMES) {
    expect(light[name]).toBe(TOKENS[name].android.light);
    expect(dark[name]).toBe(TOKENS[name].android.dark);
  }
  // A Host seeds its palette from the neutral accent on both platforms.
  expect(themeOf("android").seed).toBe("#171717");
  expect(themeOf("android-dark").seed).toBe("#EDEDED");
  expect(themeOf("ios").seed).toBe(themeOf("ios").tokens.primary);
});

test("a source network's badge fill is a token, in every platform and appearance", () => {
  for (const kind of KINDS) {
    const theme = themeOf(kind);
    for (const [network, token] of Object.entries(NETWORK_TOKEN))
      expect(networkFill(theme, network as keyof typeof NETWORK_TOKEN)).toBe(
        theme.tokens[token],
      );
  }
  // A wash is a token of its own, not a colour mixed with alpha.
  expect(NAMES).toContain("destructiveWash");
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
      expect(
        contrast(parse(AVATAR.text[platform][scheme]), bubble),
      ).toBeGreaterThanOrEqual(TEXT_MIN);
      // The initials on their grey.
      expect(
        contrast(
          parse(AVATAR.text[platform][scheme]),
          parse(AVATAR.background[platform][scheme]),
        ),
      ).toBeGreaterThanOrEqual(TEXT_MIN);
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

test("the neutral accent reads on every dark surface, and the text on it reads on the accent", () => {
  for (const background of [
    "background",
    "backgroundList",
    "card",
    "popover",
  ] as const)
    for (const platform of PLATFORMS)
      expect(
        contrast(
          drawn(platform, "dark", "primary"),
          surface(platform, "dark", background),
        ),
      ).toBeGreaterThanOrEqual(TEXT_MIN);
  for (const platform of PLATFORMS)
    for (const scheme of SCHEMES)
      expect(
        contrast(
          drawn(platform, scheme, "primaryForeground"),
          drawn(platform, scheme, "primary"),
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
    display: "largeTitle",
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
