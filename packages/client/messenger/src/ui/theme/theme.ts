import type { ColorValue } from "react-native";
import {
  avatarOf,
  colorsOf,
  resolveTokens,
  spaceIconTintsOf,
  type AvatarTint,
  type Colors,
  type Tokens,
} from "./palette";
import {
  ANDROID_RADII,
  ANDROID_SIZES,
  ANDROID_TYPE,
  IOS_RADII,
  IOS_RAMP,
  IOS_SIZES,
  IOS_TYPE,
  SPACE,
  type DynamicTypeRamp,
  type Radii,
  type Sizes,
  type TextRole,
  type TypeStyle,
} from "./scale";
import type { ColorRole, Scheme, TokenName } from "./tokens";

export type { ColorRole, Scheme, TokenName };

type Platform = "ios" | "android";

/** Everything a component reads to draw itself on this platform and appearance. */
export type Theme = {
  platform: Platform;
  /** The system appearance; `@expo/ui` hosts take it. iOS colours adapt to it by themselves. */
  scheme: Scheme;
  /** The design-system tokens: new code names these. */
  tokens: Tokens;
  /** The old colour roles, each one a token under another name. */
  colors: Colors;
  /**
   * What a `@expo/ui` host seeds its native palette from: the neutral accent
   * (C135). On iOS it is the SwiftUI tint, so a host that must keep the system's
   * own colours (a switch) takes no seed. On Android it makes the Material 3
   * palette of a Compose host, in place of the wallpaper's: monochrome, because
   * the `@expo/ui` patch (patches/, C135) seeds `SchemeMonochrome`, where the
   * upstream `SchemeTonalSpot` would give any grey seed a blue-teal hue. A
   * Compose host must always pass it, or Android 12 and later follow the wallpaper.
   */
  seed: ColorValue;
  /** The avatar monogram: one grey fill and initials pair, for everyone. */
  avatar: AvatarTint;
  /** The colours a Space icon can take, in the contract's order: a person's own choice, not the brand. */
  spaceIconTints: readonly AvatarTint[];
  type: Record<TextRole, TypeStyle>;
  /** The iOS text style of each role; Android has none. */
  ramp: Partial<Record<TextRole, DynamicTypeRamp>>;
  space: typeof SPACE;
  radius: Radii;
  size: Sizes;
};

function build(
  platform: Platform,
  scheme: Scheme,
  sibling: r<Theme> | undefined,
): Theme {
  const ios = platform === "ios";
  // An iOS colour adapts to the appearance itself, so both schemes share one set.
  const tokens = sibling?.tokens ?? resolveTokens(platform, scheme);
  return {
    platform,
    scheme,
    tokens,
    colors: sibling?.colors ?? colorsOf(tokens),
    seed: tokens.primary,
    avatar: sibling?.avatar ?? avatarOf(platform, scheme),
    spaceIconTints:
      sibling?.spaceIconTints ?? spaceIconTintsOf(platform, scheme),
    type: ios ? IOS_TYPE : ANDROID_TYPE,
    ramp: ios ? IOS_RAMP : {},
    space: SPACE,
    radius: ios ? IOS_RADII : ANDROID_RADII,
    size: ios ? IOS_SIZES : ANDROID_SIZES,
  };
}

const themes = new Map<string, Theme>();

/**
 * The theme for a platform and appearance. It is built the first time it is
 * asked for, because resolving an iOS system colour on Android means nothing,
 * and kept, so a component can depend on it.
 */
export function selectTheme(platform: string, scheme: Scheme): Theme {
  const name: Platform = platform === "ios" ? "ios" : "android";
  const key = `${name}-${scheme}`;
  const known = themes.get(key);
  if (known !== undefined) return known;
  const other: Scheme = scheme === "light" ? "dark" : "light";
  const sibling = name === "ios" ? themes.get(`${name}-${other}`) : undefined;
  const theme = build(name, scheme, sibling);
  themes.set(key, theme);
  return theme;
}

/** The colour of a role or a token. A role is the older name of a token. */
export function colorOf(
  theme: r<Theme>,
  name: ColorRole | TokenName,
): ColorValue {
  return name in theme.colors
    ? theme.colors[name as ColorRole]
    : theme.tokens[name as TokenName];
}
