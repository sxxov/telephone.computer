import type { TextProps as ComposeTextProps } from "@expo/ui/jetpack-compose";
import { FONT_SCALE_MAX, FONT_SCALE_MAX_COMPACT } from "../../limits";

/**
 * The type styles (ui-library.md §5.5). A screen names a style, never a size,
 * a weight, a SwiftUI text style or a Compose typography. Each style carries
 * what React Native draws, the Dynamic Type style it grows with on iOS, and
 * the matching SwiftUI and Compose styles, so text inside a native host
 * matches React Native text (`nativeFont`). Emphasis is `strong`: a heavier
 * weight of the same style, never a different size.
 */
export type TypeStyleName =
  | "screenTitle"
  | "heading"
  | "display"
  | "sectionHeader"
  | "rowTitle"
  | "body"
  | "supporting"
  | "button"
  | "smallButton"
  | "caption"
  | "micro"
  | "tabLabel";

type FontWeight = "400" | "500" | "600" | "700";

/** The iOS text style a React Native text grows with (`Text`'s `dynamicTypeRamp`). */
type DynamicTypeRamp =
  | "caption2"
  | "caption1"
  | "footnote"
  | "subheadline"
  | "callout"
  | "body"
  | "headline"
  | "title3"
  | "title2"
  | "title1"
  | "largeTitle";

/** What React Native draws. */
type TypeStyle = {
  fontSize: number;
  lineHeight: number;
  fontWeight: FontWeight;
  letterSpacing: number;
  /** How far large text may grow this style (see limits.ts). */
  maxFontSizeMultiplier: number;
};

/** One style on one platform, as a kit component reads it from the theme. */
export type TextStyleRole = {
  rn: TypeStyle;
  /** iOS: the Dynamic Type style it grows with. Android scales sp by itself. */
  ramp: DynamicTypeRamp | undefined;
  /** The weight `strong` draws. */
  strong: FontWeight;
};

/** Material 3's type scale, as a Compose `Text` names it. */
type TypographyStyle = NonNullable<
  NonNullable<ComposeTextProps["style"]>["typography"]
>;

type SwiftUIWeight = "regular" | "medium" | "semibold" | "bold";
type SwiftUITextStyle =
  | "largeTitle"
  | "title"
  | "title2"
  | "title3"
  | "headline"
  | "subheadline"
  | "body"
  | "callout"
  | "footnote"
  | "caption"
  | "caption2";

/**
 * What SwiftUI's `font` modifier takes for a style: a text style, which grows
 * with Dynamic Type, or, for the one style past the system's scale (`display`),
 * a point size, which does not grow (the modifier scales a size only for a
 * custom font family).
 */
type SwiftUIFont =
  | { textStyle: SwiftUITextStyle; weight: SwiftUIWeight }
  | { size: number; weight: SwiftUIWeight };
/** What a Compose `Text` style takes for a style. */
type ComposeFont = {
  typography: TypographyStyle;
  fontWeight: FontWeight;
  /**
   * How a text breaks its lines, in Compose and in React Native's `Text` on
   * Android: `paragraph` for prose (lines that fill the measure, the last
   * words tied: no short last line, AD3-3, AD4-8), `heading` for a heading or a
   * label (short, balanced lines).
   */
  lineBreak: "paragraph" | "heading";
};

type IosStyle = TextStyleRole & { swiftUI: SwiftUIFont };
type AndroidStyle = TextStyleRole & { compose: ComposeFont };

const WEIGHT: Record<SwiftUIWeight, FontWeight> = {
  regular: "400",
  medium: "500",
  semibold: "600",
  bold: "700",
};

/** The Dynamic Type ramp of each SwiftUI text style: the same styles under UIKit's names. */
const RAMP: Record<SwiftUITextStyle, DynamicTypeRamp> = {
  largeTitle: "largeTitle",
  title: "title1",
  title2: "title2",
  title3: "title3",
  headline: "headline",
  subheadline: "subheadline",
  body: "body",
  callout: "callout",
  footnote: "footnote",
  caption: "caption1",
  caption2: "caption2",
};

type Options = r<{ compact?: boolean }>;

function rn(
  metrics: readonly [number, number],
  weight: FontWeight,
  letterSpacing: number,
  options: Options,
): TypeStyle {
  return {
    fontSize: metrics[0],
    lineHeight: metrics[1],
    fontWeight: weight,
    letterSpacing,
    maxFontSizeMultiplier:
      options.compact === true ? FONT_SCALE_MAX_COMPACT : FONT_SCALE_MAX,
  };
}

/**
 * Material 3's tracking of each typography, in sp: what Compose draws text
 * with, so React Native text in the same style is set alike (AD0-12).
 */
const M3_TRACKING: Record<TypographyStyle, number> = {
  displayLarge: -0.25,
  displayMedium: 0,
  displaySmall: 0,
  headlineLarge: 0,
  headlineMedium: 0,
  headlineSmall: 0,
  titleLarge: 0,
  titleMedium: 0.15,
  titleSmall: 0.1,
  bodyLarge: 0.5,
  bodyMedium: 0.25,
  bodySmall: 0.4,
  labelLarge: 0.1,
  labelMedium: 0.5,
  labelSmall: 0.5,
};

/**
 * iOS: strong is semibold on a regular style, bold on one that is already
 * heavy. No style sets its own tracking: the system font's own, which it
 * varies with the size, stands for every style (AD0-12).
 */
function ios(
  textStyle: SwiftUITextStyle,
  metrics: readonly [number, number],
  weight: SwiftUIWeight,
  options: Options = {},
): IosStyle {
  const regular = weight === "regular" || weight === "medium";
  return {
    rn: rn(metrics, WEIGHT[weight], 0, options),
    ramp: RAMP[textStyle],
    strong: regular ? "600" : "700",
    swiftUI: { textStyle, weight },
  };
}

/**
 * iOS's `display`: React Native draws it on the Large Title ramp at 60, but
 * SwiftUI has no text style past Large Title (34), so a native host draws the
 * same size fixed, in the same weight (AD0-14).
 */
function iosDisplay(
  metrics: readonly [number, number],
  weight: SwiftUIWeight,
): IosStyle {
  return {
    ...ios("largeTitle", metrics, weight, { compact: true }),
    swiftUI: { size: metrics[0], weight },
  };
}

/** Android: strong is M3's emphasized weight, 500 on a regular style and 600 on a medium one; tracking is M3's. */
function android(
  typography: TypographyStyle,
  metrics: readonly [number, number],
  weight: FontWeight,
  options: Options = {},
): AndroidStyle {
  return {
    rn: rn(metrics, weight, M3_TRACKING[typography], options),
    ramp: undefined,
    strong: weight === "400" ? "500" : "600",
    compose: {
      typography,
      fontWeight: weight,
      lineBreak: typography.startsWith("body") ? "paragraph" : "heading",
    },
  };
}

/**
 * iOS: the system text styles at the default size (ui.md 1.3). `display` is
 * the one style past the system's scale: a big number about 1.8 times the
 * large title, growing on the Large Title ramp (AD0-14). A section header is
 * the native grouped list's own, Title 3 bold, so React Native lists and
 * native forms draw one header, clearly above a row's title (AD0-15).
 */
export const IOS_TYPE_STYLES: Record<TypeStyleName, IosStyle> = {
  screenTitle: ios("largeTitle", [34, 41], "bold"),
  heading: ios("title2", [22, 28], "semibold"),
  display: iosDisplay([60, 72], "bold"),
  sectionHeader: ios("title3", [20, 25], "bold"),
  rowTitle: ios("body", [17, 22], "regular"),
  body: ios("body", [17, 22], "regular"),
  supporting: ios("subheadline", [15, 20], "regular"),
  button: ios("headline", [17, 22], "semibold"),
  smallButton: ios("subheadline", [15, 20], "semibold"),
  caption: ios("footnote", [13, 18], "regular"),
  micro: ios("caption2", [11, 13], "semibold", { compact: true }),
  // The system draws its own segment labels; this is what the kit draws in their place.
  tabLabel: ios("subheadline", [15, 20], "semibold", { compact: true }),
};

/**
 * Android: the M3 type scale in sp (ui.md 1.10). `button` is the medium
 * button's titleMedium, the size of every bottom action; small buttons and
 * chips take labelLarge (`smallButton`). `display` is displayLarge, about
 * twice the large title (AD0-14).
 */
export const ANDROID_TYPE_STYLES: Record<TypeStyleName, AndroidStyle> = {
  screenTitle: android("headlineMedium", [28, 36], "400"),
  heading: android("titleLarge", [22, 28], "400"),
  display: android("displayLarge", [57, 64], "400", { compact: true }),
  sectionHeader: android("titleSmall", [14, 20], "500"),
  rowTitle: android("bodyLarge", [16, 24], "400"),
  body: android("bodyLarge", [16, 24], "400"),
  supporting: android("bodyMedium", [14, 20], "400"),
  button: android("titleMedium", [16, 24], "500"),
  smallButton: android("labelLarge", [14, 20], "500"),
  caption: android("bodySmall", [12, 16], "400"),
  micro: android("labelSmall", [11, 16], "500", { compact: true }),
  tabLabel: android("titleSmall", [14, 20], "500", { compact: true }),
};

/**
 * A type style for a native host: SwiftUI's `font` modifier takes the iOS
 * one, a Compose `Text` style the Android one. `strong` takes the style's
 * emphasized weight, as React Native text does.
 */
export function nativeFont(
  style: TypeStyleName,
  platform: "ios",
  options?: r<{ strong?: boolean }>,
): SwiftUIFont;
export function nativeFont(
  style: TypeStyleName,
  platform: "android",
  options?: r<{ strong?: boolean }>,
): ComposeFont;
export function nativeFont(
  style: TypeStyleName,
  platform: "ios" | "android",
  options: r<{ strong?: boolean }> = {},
): SwiftUIFont | ComposeFont {
  const strong = options.strong === true;
  if (platform === "android") {
    const { compose, strong: weight } = ANDROID_TYPE_STYLES[style];
    return strong ? { ...compose, fontWeight: weight } : compose;
  }
  const { swiftUI, strong: weight } = IOS_TYPE_STYLES[style];
  return strong
    ? { ...swiftUI, weight: weight === "700" ? "bold" : "semibold" }
    : swiftUI;
}

/**
 * The iOS content size categories as React Native's font scale reports them
 * (extra small to the largest accessibility size), and the sizes the system
 * draws Large Title and Headline at in each.
 */
const IOS_FONT_SCALES = [
  0.823, 0.882, 0.941, 1, 1.118, 1.235, 1.353, 1.786, 2.143, 2.643, 3.143,
  3.571,
] as const;
const LARGE_TITLE_RAMP = [31, 32, 33, 34, 36, 38, 40, 44, 48, 52, 56, 60];
const HEADLINE_RAMP = [14, 15, 16, 17, 19, 21, 23, 28, 33, 40, 47, 53];
/** The bar's own title stops at the largest standard size: the bar does not grow. */
const LARGEST_STANDARD = 6;

/** The category of a font scale: the nearest one. */
function categoryOf(fontScale: number): number {
  let nearest = 0;
  IOS_FONT_SCALES.forEach((scale: number, index: number) => {
    const best = IOS_FONT_SCALES[nearest] ?? 1;
    if (Math.abs(scale - fontScale) < Math.abs(best - fontScale))
      nearest = index;
  });
  return nearest;
}

type BarFont = { fontSize: number; fontWeight: FontWeight };

/**
 * The fonts of the navigation bar's titles on iOS at a font scale (AD0-107).
 * The native stack draws them at a fixed size once a title colour is set, so
 * the theme hands it the size the system would draw: the large title on the
 * Large Title ramp, up to `screenTitle`'s cap, as every large title the kit
 * draws grows; the inline title on Headline's, up to the largest standard
 * size. Android's collapsed title is the title role (`heading`, titleLarge): left to the toolbar's own default it was drawn
 * at about 16 dp whatever the text size, half the size of the rows under it at font scale 2.0 (UL-73-SPACE-4 item 2); the
 * native toolbar takes the size in sp, so it grows with the system font as the body does.
 */
export function barTitleFonts(
  platform: "ios" | "android",
  fontScale: number,
): { title: BarFont; largeTitle: BarFont } {
  if (platform === "android") {
    const { heading, screenTitle } = ANDROID_TYPE_STYLES;
    return {
      title: {
        fontSize: heading.rn.fontSize,
        fontWeight: heading.rn.fontWeight,
      },
      largeTitle: {
        fontSize: screenTitle.rn.fontSize,
        fontWeight: screenTitle.rn.fontWeight,
      },
    };
  }
  const category = categoryOf(fontScale);
  // The inline title is Headline, as the kit's `button` style is.
  const { screenTitle, button } = IOS_TYPE_STYLES;
  const base = screenTitle.rn.fontSize;
  const large = LARGE_TITLE_RAMP[category] ?? base;
  const inline =
    HEADLINE_RAMP[Math.min(category, LARGEST_STANDARD)] ?? button.rn.fontSize;
  return {
    title: { fontSize: inline, fontWeight: button.rn.fontWeight },
    largeTitle: {
      fontSize: Math.min(large, base * screenTitle.rn.maxFontSizeMultiplier),
      fontWeight: screenTitle.rn.fontWeight,
    },
  };
}
