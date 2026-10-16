import { ANDROID_COLORS, IOS_COLORS, type Colors } from "./palette";
import {
  ANDROID_RADII,
  ANDROID_SIZES,
  ANDROID_TYPE,
  IOS_RADII,
  IOS_SIZES,
  IOS_TYPE,
  SPACE,
  type Radii,
  type Sizes,
  type TextRole,
  type TypeStyle,
} from "./scale";

type Platform = "ios" | "android";

/** A colour role whose value is one colour (not the network table). */
export type ColorRole = {
  [K in keyof Colors]: Colors[K] extends string ? K : never;
}[keyof Colors];

/** Everything a component reads to draw itself on this platform. */
export type Theme = {
  platform: Platform;
  /** Native Liquid Glass is drawn: iOS 26, and not Reduce Transparency. */
  glass: boolean;
  colors: Colors;
  type: Record<TextRole, TypeStyle>;
  space: typeof SPACE;
  radius: Radii;
  size: Sizes;
};

function iosTheme(glass: boolean): Theme {
  return {
    platform: "ios",
    glass,
    colors: IOS_COLORS,
    type: IOS_TYPE,
    space: SPACE,
    radius: IOS_RADII,
    size: IOS_SIZES,
  };
}

const IOS_GLASS = iosTheme(true);
const IOS_OPAQUE = iosTheme(false);
const ANDROID: Theme = {
  platform: "android",
  glass: false,
  colors: ANDROID_COLORS,
  type: ANDROID_TYPE,
  space: SPACE,
  radius: ANDROID_RADII,
  size: ANDROID_SIZES,
};

/**
 * The theme for a platform. `nativeGlass` says iOS may draw Liquid Glass (the
 * OS has it and the person has not asked to reduce transparency); without it
 * iOS keeps its colours and metrics on opaque surfaces. Android never draws
 * glass.
 */
export function selectTheme(platform: string, nativeGlass: boolean): Theme {
  if (platform !== "ios") return ANDROID;
  return nativeGlass ? IOS_GLASS : IOS_OPAQUE;
}
