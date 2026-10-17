/**
 * The design system's colour tokens, in the style of shadcn and Tailwind: a
 * semantic name, a light value and a dark value for each platform (C132,
 * ui.md section 1.2). This file is plain data, so it loads without React
 * Native; `palette.ts` turns it into the colours a view draws.
 *
 * - iOS: a token with a `system` name resolves to that system colour
 *   (`PlatformColor`), which adapts to light and dark by itself. A token
 *   without one resolves to `DynamicColorIOS`, because no system colour fits:
 *   the teal, its fill, and every colour whose system value misses the 4.5:1
 *   of ui.md section 1.9. Either way `light` and `dark` are the values the
 *   system draws, which fades and the contrast tests read; they never reach a
 *   view for a system colour.
 * - Android: a Material 3 light and dark scheme seeded from the same teal,
 *   picked with the scheme.
 *
 * A `PlatformColor` cannot be mixed in JavaScript, so a wash (a tint at some
 * alpha) is a token of its own with both alphas written out.
 */
export type Scheme = "light" | "dark";

type Pair = { readonly light: string; readonly dark: string };

/**
 * An iOS value: a system colour by name, or the two values it is drawn from.
 * `highContrast` is what Increase Contrast draws instead, for a colour that is
 * not a system colour (a system colour adapts to it by itself).
 */
export type IosSource = Pair & {
  readonly system?: string;
  readonly highContrast?: Pair;
};

export type TokenSpec = { readonly ios: IosSource; readonly android: Pair };

/** The same value in both appearances. */
function same(value: string): Pair {
  return { light: value, dark: value };
}

/** A system colour, with the values the system draws for it. */
function system(name: string, light: string, dark: string): IosSource {
  return { system: name, light, dark };
}

/** A colour with no system equivalent, drawn from its own two values. */
function dynamic(light: string, dark: string, highContrast?: Pair): IosSource {
  return highContrast === undefined
    ? { light, dark }
    : { light, dark, highContrast };
}

/** The teal the Android scheme is seeded from, and the iOS tint's light value. */
export const BRAND_SEED = "#006971";
const IOS_TEAL = "#0B6F78";
/** The tint under Increase Contrast: 7:1 or better on every surface text sits on. */
const IOS_TEAL_CONTRAST: Pair = { light: "#00535B", dark: "#8BE8F0" };

/**
 * Every token. Group one is the shadcn set (background to ring); group two is
 * the app's own: surfaces, states, washes, the bubbles, the networks and the
 * press states.
 */
export const TOKENS = {
  // The shadcn set.
  /** Behind inset grouped lists, sheets and every screen but the chat list. */
  background: {
    ios: system("systemGroupedBackground", "#F2F2F7", "#000000"),
    android: { light: "#F5FAFB", dark: "#0E1415" },
  },
  foreground: {
    ios: system("label", "#000000", "#FFFFFF"),
    android: { light: "#171D1E", dark: "#DEE3E5" },
  },
  /** Grouped cells and cards. */
  card: {
    ios: system("secondarySystemGroupedBackground", "#FFFFFF", "#1C1C1E"),
    android: { light: "#EFF5F6", dark: "#171D1E" },
  },
  /** Search capsules and other quiet fills. */
  muted: {
    ios: system(
      "tertiarySystemFill",
      "rgba(118,118,128,0.12)",
      "rgba(118,118,128,0.24)",
    ),
    android: { light: "#E3E9EA", dark: "#252B2C" },
  },
  /**
   * Secondary text. The system's secondary label is 0.60 over white, 3.4:1,
   * short of 4.5:1 (and on the search fill), so light is 0.78; dark is the system's.
   */
  mutedForeground: {
    ios: dynamic("rgba(60,60,67,0.78)", "rgba(235,235,245,0.60)", {
      light: "rgba(60,60,67,0.92)",
      dark: "rgba(235,235,245,0.85)",
    }),
    android: { light: "#3F484A", dark: "#BFC8CA" },
  },
  /** Links, toggles, selected tabs, unread badges, primary buttons. */
  primary: {
    ios: dynamic(IOS_TEAL, "#4FD1DC", IOS_TEAL_CONTRAST),
    android: { light: BRAND_SEED, dark: "#4FD8E3" },
  },
  primaryForeground: {
    ios: dynamic("#FFFFFF", "#00363B"),
    android: { light: "#FFFFFF", dark: "#00363B" },
  },
  /** The Android tonal button; the iOS tint fill. */
  secondary: {
    ios: dynamic("#DDF0F1", "#12353A"),
    android: { light: "#CDE7EA", dark: "#324B4E" },
  },
  secondaryForeground: {
    ios: system("label", "#000000", "#FFFFFF"),
    android: { light: "#171D1E", dark: "#CDE7EA" },
  },
  /** Quote boxes, chips, badges and icon tiles in the tint. */
  accent: {
    ios: dynamic("#DDF0F1", "#12353A"),
    android: { light: "#9EF0F8", dark: "#004F56" },
  },
  accentForeground: {
    ios: system("label", "#000000", "#FFFFFF"),
    android: { light: "#002023", dark: "#9EF0F8" },
  },
  /** Destructive text and glyphs. The system red is 3.4:1 on white, so light is darker. */
  destructive: {
    ios: dynamic("#CC0014", "#FF6961", { light: "#A3000F", dark: "#FF9C95" }),
    android: { light: "#BA1A1A", dark: "#FFB4AB" },
  },
  border: {
    ios: system("separator", "rgba(60,60,67,0.29)", "rgba(84,84,88,0.65)"),
    android: { light: "#BEC8CA", dark: "#3F484A" },
  },
  ring: {
    ios: dynamic(IOS_TEAL, "#4FD1DC", IOS_TEAL_CONTRAST),
    android: { light: BRAND_SEED, dark: "#4FD8E3" },
  },

  // The app's own tokens.
  /** Behind a full-bleed list (the chat list). */
  backgroundList: {
    ios: system("systemBackground", "#FFFFFF", "#000000"),
    android: { light: "#F5FAFB", dark: "#0E1415" },
  },
  /** The opaque stand-in for a glass sheet or popover. */
  popover: {
    ios: dynamic("#FAFBFC", "#1C1C1E"),
    android: { light: "#EFF5F6", dark: "#171D1E" },
  },
  /** The opaque stand-in for a floating control, and the ring behind a badge. */
  floating: {
    ios: system("systemGray5", "#E5E5EA", "#2C2C2E"),
    android: { light: "#E3E9EA", dark: "#252B2C" },
  },
  /** Chevrons and disabled glyphs: decoration, never meaning. */
  subtle: {
    ios: system(
      "tertiaryLabel",
      "rgba(60,60,67,0.30)",
      "rgba(235,235,245,0.30)",
    ),
    android: { light: "#6F797A", dark: "#899294" },
  },
  disabled: {
    ios: dynamic("rgba(120,120,128,0.16)", "rgba(120,120,128,0.32)"),
    android: { light: "rgba(23,29,30,0.12)", dark: "rgba(222,227,229,0.12)" },
  },
  disabledForeground: {
    ios: dynamic("rgba(60,60,67,0.60)", "rgba(235,235,245,0.30)"),
    android: { light: "rgba(23,29,30,0.38)", dark: "rgba(222,227,229,0.38)" },
  },
  /** The wash behind a destructive glyph (12% of the destructive colour). */
  destructiveWash: {
    ios: dynamic("rgba(204,0,20,0.12)", "rgba(255,105,97,0.18)"),
    android: { light: "rgba(186,26,26,0.12)", dark: "rgba(255,180,171,0.16)" },
  },
  /** Tinted glass: the primary button (88%) and a small control (14%). */
  primaryGlass: {
    ios: dynamic("rgba(11,111,120,0.88)", "rgba(79,209,220,0.88)"),
    android: { light: "rgba(0,105,113,0.88)", dark: "rgba(79,216,227,0.88)" },
  },
  primaryGlassSoft: {
    ios: dynamic("rgba(11,111,120,0.14)", "rgba(79,209,220,0.14)"),
    android: { light: "rgba(0,105,113,0.14)", dark: "rgba(79,216,227,0.14)" },
  },
  /** "Not sent", "Couldn't send", Retry. */
  failure: {
    ios: dynamic("#B42318", "#FF8A80", { light: "#8F1A10", dark: "#FFA399" }),
    android: { light: "#BA1A1A", dark: "#FFB4AB" },
  },
  /** "Waiting for network". */
  offline: {
    ios: dynamic("#8F5400", "#FFB454", { light: "#6E4000", dark: "#FFCB85" }),
    android: { light: "#8F5400", dark: "#FFB454" },
  },
  /** The dim behind a confirmation or a modal sheet. */
  scrim: {
    ios: dynamic("rgba(0,0,0,0.32)", "rgba(0,0,0,0.50)"),
    android: { light: "rgba(0,0,0,0.32)", dark: "rgba(0,0,0,0.50)" },
  },
  /** The translucent dark pill on a photo, for the time over it. */
  mediaScrim: {
    ios: same("rgba(0,0,0,0.55)"),
    android: same("rgba(0,0,0,0.55)"),
  },
  /** Behind a photo that has not drawn, and where it could not. */
  photoPlaceholder: {
    ios: dynamic("#D9E0E6", "#2C3236"),
    android: { light: "#D9E0E6", dark: "#2C3236" },
  },
  bubbleIn: {
    ios: dynamic("#FFFFFF", "#26262A"),
    android: { light: "#E9EFF0", dark: "#1B2122" },
  },
  bubbleInForeground: {
    ios: system("label", "#000000", "#FFFFFF"),
    android: { light: "#171D1E", dark: "#DEE3E5" },
  },
  bubbleOut: { ios: same(IOS_TEAL), android: same(BRAND_SEED) },
  bubbleOutForeground: { ios: same("#FFFFFF"), android: same("#FFFFFF") },
  /** Text and glyphs on a fill that is the same in light and dark: a network badge, the time on a photo. */
  fixedForeground: { ios: same("#FFFFFF"), android: same("#FFFFFF") },
  /** Network badge fills; the badge glyphs are generic, never the real logos. */
  networkWhatsapp: { ios: same("#168A4A"), android: same("#168A4A") },
  networkInstagram: { ios: same("#C1356F"), android: same("#C1356F") },
  networkMessenger: { ios: same("#0A6CF0"), android: same("#0A6CF0") },
  /**
   * Press states. iOS: the highlight behind a pressed row. Android: the M3
   * pressed state layer, the foreground colour at 10%, which is the ripple.
   */
  pressed: {
    ios: system("systemGray5", "#E5E5EA", "#2C2C2E"),
    android: { light: "rgba(23,29,30,0.10)", dark: "rgba(222,227,229,0.10)" },
  },
  /** The same on a primary-filled control: the on-primary colour at 10%. */
  pressedOnPrimary: {
    ios: dynamic("rgba(255,255,255,0.16)", "rgba(0,54,59,0.16)"),
    android: { light: "rgba(255,255,255,0.10)", dark: "rgba(0,54,59,0.10)" },
  },
} as const satisfies Record<string, TokenSpec>;

export type TokenName = keyof typeof TOKENS;

/**
 * The colour roles components read today, each resolving to a token (C132).
 * They stay the read API until NU-15 removes them; new code names tokens.
 */
export const ROLE_TOKEN = {
  page: "background",
  pageList: "backgroundList",
  surface: "card",
  surfaceFloating: "floating",
  surfaceSheet: "popover",
  fill: "muted",
  label: "foreground",
  labelSecondary: "mutedForeground",
  labelTertiary: "subtle",
  separator: "border",
  tint: "primary",
  onTint: "primaryForeground",
  tintContainer: "accent",
  onTintContainer: "accentForeground",
  tonal: "secondary",
  onTonal: "secondaryForeground",
  destructive: "destructive",
  error: "failure",
  warning: "offline",
  disabledFill: "disabled",
  disabledLabel: "disabledForeground",
  scrim: "scrim",
  bubbleIn: "bubbleIn",
  onBubbleIn: "bubbleInForeground",
  bubbleOut: "bubbleOut",
  onBubbleOut: "bubbleOutForeground",
  onFixed: "fixedForeground",
  photoPlaceholder: "photoPlaceholder",
  mediaScrim: "mediaScrim",
} as const satisfies Record<string, TokenName>;

export type ColorRole = keyof typeof ROLE_TOKEN;

/** The network badge fill tokens, by source network. */
export const NETWORK_TOKEN = {
  whatsapp: "networkWhatsapp",
  instagram: "networkInstagram",
  facebook_messenger: "networkMessenger",
} as const satisfies Record<string, TokenName>;

export type AvatarTintSpec = {
  readonly background: TokenSpec;
  readonly text: TokenSpec;
};

function tint(background: Pair, text: Pair): AvatarTintSpec {
  return {
    background: { ios: background, android: background },
    text: { ios: text, android: text },
  };
}

/**
 * Initials on a tint; a person or chat keeps one pair (see Avatar). Light is a
 * pale fill with dark text, dark a deep fill with pale text, so the text also
 * reads as a sender's name on the incoming bubble.
 */
export const AVATAR_TINTS: readonly AvatarTintSpec[] = [
  tint(
    { light: "#E4ECF7", dark: "#1F3047" },
    { light: "#24456E", dark: "#B9D1F2" },
  ),
  tint(
    { light: "#F6E7DC", dark: "#46301F" },
    { light: "#7A3E14", dark: "#F0C9A8" },
  ),
  tint(
    { light: "#E3F1E6", dark: "#1E3A26" },
    { light: "#1F5A2E", dark: "#B4DFBF" },
  ),
  tint(
    { light: "#EFE5F5", dark: "#3A2748" },
    { light: "#5A2D78", dark: "#DCC0EE" },
  ),
  tint(
    { light: "#F5E9E9", dark: "#472626" },
    { light: "#7A2323", dark: "#EFBFBF" },
  ),
  tint(
    { light: "#E6EEF0", dark: "#1F3A40" },
    { light: "#21505A", dark: "#B5DAE2" },
  ),
];
