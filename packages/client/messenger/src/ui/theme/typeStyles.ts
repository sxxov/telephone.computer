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

export type FontWeight = "400" | "500" | "600" | "700";

/** The iOS text style a React Native text grows with (`Text`'s `dynamicTypeRamp`). */
export type DynamicTypeRamp =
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
export type TypeStyle = {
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

/** What SwiftUI's `font` modifier takes for a style. */
type SwiftUIFont = { textStyle: SwiftUITextStyle; weight: SwiftUIWeight };
/** What a Compose `Text` style takes for a style. */
type ComposeFont = { typography: TypographyStyle; fontWeight: FontWeight };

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

type Options = r<{ letterSpacing?: number; compact?: boolean }>;

function rn(
  size: number,
  line: number,
  weight: FontWeight,
  options: Options,
): TypeStyle {
  return {
    fontSize: size,
    lineHeight: line,
    fontWeight: weight,
    letterSpacing: options.letterSpacing ?? 0,
    maxFontSizeMultiplier:
      options.compact === true ? FONT_SCALE_MAX_COMPACT : FONT_SCALE_MAX,
  };
}

/** iOS: strong is semibold on a regular style, bold on one that is already heavy. */
function ios(
  textStyle: SwiftUITextStyle,
  metrics: readonly [number, number],
  weight: SwiftUIWeight,
  options: Options = {},
): IosStyle {
  const regular = weight === "regular" || weight === "medium";
  return {
    rn: rn(metrics[0], metrics[1], WEIGHT[weight], options),
    ramp: RAMP[textStyle],
    strong: regular ? "600" : "700",
    swiftUI: { textStyle, weight },
  };
}

/** Android: strong is M3's emphasized weight, 500 on a regular style and 600 on a medium one. */
function android(
  typography: TypographyStyle,
  metrics: readonly [number, number],
  weight: FontWeight,
  options: Options = {},
): AndroidStyle {
  return {
    rn: rn(metrics[0], metrics[1], weight, options),
    ramp: undefined,
    strong: weight === "400" ? "500" : "600",
    compose: { typography, fontWeight: weight },
  };
}

/** iOS: the system text styles at the default size (ui.md 1.3). */
export const IOS_TYPE_STYLES: Record<TypeStyleName, IosStyle> = {
  screenTitle: ios("largeTitle", [34, 41], "bold", { letterSpacing: 0.2 }),
  heading: ios("title2", [22, 28], "semibold"),
  display: ios("largeTitle", [34, 41], "bold", { compact: true }),
  sectionHeader: ios("headline", [17, 22], "semibold"),
  rowTitle: ios("body", [17, 22], "regular"),
  body: ios("body", [17, 22], "regular"),
  supporting: ios("subheadline", [15, 20], "regular"),
  button: ios("headline", [17, 22], "semibold"),
  smallButton: ios("subheadline", [15, 20], "semibold"),
  caption: ios("footnote", [13, 18], "regular"),
  micro: ios("caption2", [11, 13], "semibold", {
    letterSpacing: 0.3,
    compact: true,
  }),
  // The system draws its own segment labels; this is what the kit draws in their place.
  tabLabel: ios("subheadline", [15, 20], "semibold", { compact: true }),
};

/**
 * Android: the M3 type scale in sp (ui.md 1.10). `button` is the medium
 * button's titleMedium, the size of every bottom action; small buttons and
 * chips take labelLarge (`smallButton`).
 */
export const ANDROID_TYPE_STYLES: Record<TypeStyleName, AndroidStyle> = {
  screenTitle: android("headlineMedium", [28, 36], "400"),
  heading: android("titleLarge", [22, 28], "400"),
  display: android("displaySmall", [36, 44], "400", { compact: true }),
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
