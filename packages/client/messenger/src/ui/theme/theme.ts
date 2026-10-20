import type { SourceNetwork } from "@common/contracts/source";
import type { ColorValue } from "react-native";
import {
  ANDROID_LAYOUT,
  IOS_LAYOUT,
  SPACING,
  type LayoutRoles,
} from "./layout";
import { MOTION_ROLES } from "./motion";
import {
  avatarOf,
  resolveColors,
  spaceIconTintsOf,
  type AvatarTint,
  type ColorRoles,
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
import type { Scheme } from "./spec";
import { MONO_FONT, STATE_ROLES, type StateRoles } from "./states";
import { NETWORK_TOKEN, type TokenName } from "./tokens";
import {
  ANDROID_TYPE_STYLES,
  IOS_TYPE_STYLES,
  type TextStyleRole,
  type TypeStyleName,
} from "./typeStyles";

export type { Scheme, TokenName };

type Platform = "ios" | "android";

/**
 * Everything a kit component reads to draw itself on this platform and
 * appearance (ui-library.md §5.5): the roles, and theme v1's names, which
 * resolve to them until UL-30 removes them.
 */
export type Theme = {
  platform: Platform;
  /** The system appearance; `@expo/ui` hosts take it. iOS colours adapt to it by themselves. */
  scheme: Scheme;
  /** The semantic colour roles: the surface ladder, text, accent, status, lines, state, scrims and content. */
  color: ColorRoles;
  /** The type styles, each with its React Native style, Dynamic Type ramp and `strong` weight. */
  textStyle: Record<TypeStyleName, TextStyleRole>;
  /** The spacing scale, for the kit only; screens use the layout roles. */
  spacing: typeof SPACING;
  layout: LayoutRoles;
  /** The radius roles (and theme v1's radii). */
  radius: Radii;
  /** The size roles: icons, avatars, tiles, controls and the touch target (and theme v1's sizes). */
  size: Sizes;
  motion: typeof MOTION_ROLES;
  /** The state layers' values that are not colours (the colours are `color.state`). */
  state: StateRoles;
  /** The fixed-width face, for a code the person reads out. */
  font: { mono: string };
  /**
   * What a `@expo/ui` host seeds its native palette from: the accent (C135).
   * On iOS it is the SwiftUI tint, so a host that must keep the system's own
   * colours (a switch) takes no seed. On Android it makes the Material 3
   * palette of a Compose host, in place of the wallpaper's: monochrome,
   * because the `@expo/ui` patch (patches/, C135) seeds `SchemeMonochrome`. A
   * Compose host must always pass it, or Android 12 and later follow the wallpaper.
   */
  seed: ColorValue;
  /** The avatar monogram: one grey fill and initials pair, for everyone. */
  avatar: AvatarTint;
  /** The colours a Space icon can take, in the contract's order: a person's own choice, not the brand. */
  spaceIconTints: readonly AvatarTint[];
  /** @deprecated Theme v1's colour tokens; each is a role of `color`. */
  tokens: Tokens;
  /** @deprecated Theme v1's text roles; read `textStyle`. */
  type: Record<TextRole, TypeStyle>;
  /** @deprecated The iOS text style of each v1 role; Android has none. */
  ramp: Partial<Record<TextRole, DynamicTypeRamp>>;
  /** @deprecated Theme v1's spacing steps; read `layout` (or `spacing` in the kit). */
  space: typeof SPACE;
};

function build(
  platform: Platform,
  scheme: Scheme,
  sibling: r<Theme> | undefined,
): Theme {
  const ios = platform === "ios";
  // An iOS colour adapts to the appearance itself, so both schemes share one set.
  const colors =
    sibling === undefined
      ? resolveColors(platform, scheme)
      : { color: sibling.color, tokens: sibling.tokens };
  return {
    platform,
    scheme,
    color: colors.color,
    textStyle: ios ? IOS_TYPE_STYLES : ANDROID_TYPE_STYLES,
    spacing: SPACING,
    layout: ios ? IOS_LAYOUT : ANDROID_LAYOUT,
    radius: ios ? IOS_RADII : ANDROID_RADII,
    size: ios ? IOS_SIZES : ANDROID_SIZES,
    motion: MOTION_ROLES,
    state: STATE_ROLES,
    font: { mono: MONO_FONT[platform] },
    seed: colors.color.accent.fill,
    avatar: sibling?.avatar ?? avatarOf(platform, scheme),
    spaceIconTints:
      sibling?.spaceIconTints ?? spaceIconTintsOf(platform, scheme),
    tokens: colors.tokens,
    type: ios ? IOS_TYPE : ANDROID_TYPE,
    ramp: ios ? IOS_RAMP : {},
    space: SPACE,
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

/** The badge fill of a source network. */
export function networkFill(
  theme: r<Theme>,
  network: SourceNetwork,
): ColorValue {
  return theme.tokens[NETWORK_TOKEN[network]];
}
