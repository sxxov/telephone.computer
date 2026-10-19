/**
 * The design system's colour tokens, in the style of shadcn and Tailwind: a
 * semantic name, a light value and a dark value for each platform (C132,
 * ui.md section 1.2). This file is plain data, so it loads without React
 * Native; `palette.ts` turns it into the colours a view draws.
 *
 * - iOS: a token with a `system` name resolves to that system colour
 *   (`PlatformColor`), which adapts to light and dark by itself. A token
 *   without one resolves to `DynamicColorIOS`, because no system colour fits:
 *   the neutral accent, and every colour whose system value misses the 4.5:1
 *   of ui.md section 1.9. Either way `light` and `dark` are the values the
 *   system draws, which fades and the contrast tests read; they never reach a
 *   view for a system colour.
 * - Android: a monochrome Material 3 light and dark scheme, picked with the
 *   scheme: neutral greys with no hue and no wallpaper colour (C135).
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

/**
 * The accent: the colour the app picks itself where it needs one (C135).
 * Near-black on white, near-white on black, with the opposite neutral for what
 * is drawn on it. It is a grey with no hue, so it is also the tint a
 * `@expo/ui` host seeds from.
 */
const ACCENT: Pair = { light: "#171717", dark: "#EDEDED" };
const ON_ACCENT: Pair = { light: "#FFFFFF", dark: "#0A0A0A" };

/** The accent at some alpha, light and dark: the Android press state. */
function accentWash(alpha: string): Pair {
  return {
    light: `rgba(23,23,23,${alpha})`,
    dark: `rgba(237,237,237,${alpha})`,
  };
}

/** A colour of the app's own that is the same pair on both platforms: iOS draws it dynamically. */
function chosen(pair: Pair): TokenSpec {
  return { ios: dynamic(pair.light, pair.dark), android: pair };
}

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
    android: { light: "#FAFAFA", dark: "#0A0A0A" },
  },
  foreground: {
    ios: system("label", "#000000", "#FFFFFF"),
    android: { light: "#171717", dark: "#EDEDED" },
  },
  /** Grouped cells and cards; on Android M3's surfaceContainer, the segments of a list group. */
  card: {
    ios: system("secondarySystemGroupedBackground", "#FFFFFF", "#1C1C1E"),
    android: { light: "#EEEEEE", dark: "#1C1C1C" },
  },
  /** Search capsules and other quiet fills. */
  muted: {
    ios: system(
      "tertiarySystemFill",
      "rgba(118,118,128,0.12)",
      "rgba(118,118,128,0.24)",
    ),
    android: { light: "#E8E8E8", dark: "#262626" },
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
    android: { light: "#4A4A4A", dark: "#A3A3A3" },
  },
  /** Links, selected tabs, unread badges, primary buttons: the neutral accent. */
  primary: chosen(ACCENT),
  primaryForeground: chosen(ON_ACCENT),
  /** The Android tonal button; the iOS quiet fill. */
  secondary: {
    ios: system(
      "tertiarySystemFill",
      "rgba(118,118,128,0.12)",
      "rgba(118,118,128,0.24)",
    ),
    android: { light: "#E8E8E8", dark: "#262626" },
  },
  secondaryForeground: {
    ios: system("label", "#000000", "#FFFFFF"),
    android: { light: "#171717", dark: "#EDEDED" },
  },
  /** Quote boxes, chips, badges and icon tiles: a neutral fill. */
  accent: {
    ios: system(
      "tertiarySystemFill",
      "rgba(118,118,128,0.12)",
      "rgba(118,118,128,0.24)",
    ),
    android: { light: "#E5E5E5", dark: "#2E2E2E" },
  },
  /**
   * An icon container, and the chosen item of a menu: on Android a step darker
   * than the list segments (card), so it reads on them (ui.md 1.10); on iOS the
   * quiet fill, as `accent`. Its text and glyphs are `accentForeground`.
   */
  container: {
    ios: system(
      "tertiarySystemFill",
      "rgba(118,118,128,0.12)",
      "rgba(118,118,128,0.24)",
    ),
    android: { light: "#DCDCDC", dark: "#333333" },
  },
  accentForeground: {
    ios: system("label", "#000000", "#FFFFFF"),
    android: { light: "#171717", dark: "#EDEDED" },
  },
  /** Destructive text and glyphs. The system red is 3.4:1 on white, so light is darker. */
  destructive: {
    ios: dynamic("#CC0014", "#FF6961", { light: "#A3000F", dark: "#FF9C95" }),
    android: { light: "#BA1A1A", dark: "#FFB4AB" },
  },
  border: {
    ios: system("separator", "rgba(60,60,67,0.29)", "rgba(84,84,88,0.65)"),
    android: { light: "#CACACA", dark: "#333333" },
  },
  ring: chosen(ACCENT),

  // The app's own tokens.
  /** Behind a full-bleed list (the chat list). */
  backgroundList: {
    ios: system("systemBackground", "#FFFFFF", "#000000"),
    android: { light: "#FAFAFA", dark: "#0A0A0A" },
  },
  /**
   * Behind a list screen in Google's Settings look (Settings, chat settings,
   * DR-08): on Android M3's surfaceContainer in light, so the segments on it
   * (`cardGrouped`) are lighter than the page, and the darkest surface in dark,
   * under segments a step lighter. iOS keeps its grouped background.
   */
  backgroundGrouped: {
    ios: system("systemGroupedBackground", "#F2F2F7", "#000000"),
    android: { light: "#EEEEEE", dark: "#0A0A0A" },
  },
  /**
   * The segments of a list group on `backgroundGrouped`: on Android M3's
   * surfaceContainerLowest (white) in light and surfaceContainer in dark, so
   * the grey avatars and icon containers read on them. iOS keeps its cells.
   */
  cardGrouped: {
    ios: system("secondarySystemGroupedBackground", "#FFFFFF", "#1C1C1E"),
    android: { light: "#FFFFFF", dark: "#1C1C1C" },
  },
  /** The opaque stand-in for a glass sheet or popover. */
  popover: {
    ios: dynamic("#FAFAFA", "#1C1C1E"),
    android: { light: "#F4F4F4", dark: "#141414" },
  },
  /** The opaque stand-in for a floating control, and the ring behind a badge. */
  floating: {
    ios: system("systemGray5", "#E5E5EA", "#2C2C2E"),
    android: { light: "#E8E8E8", dark: "#1F1F1F" },
  },
  /** Chevrons and disabled glyphs: decoration, never meaning. */
  subtle: {
    ios: system(
      "tertiaryLabel",
      "rgba(60,60,67,0.30)",
      "rgba(235,235,245,0.30)",
    ),
    android: { light: "#737373", dark: "#8A8A8A" },
  },
  disabled: {
    ios: dynamic("rgba(120,120,128,0.16)", "rgba(120,120,128,0.32)"),
    android: {
      light: "rgba(23,23,23,0.12)",
      dark: "rgba(237,237,237,0.12)",
    },
  },
  disabledForeground: {
    ios: dynamic("rgba(60,60,67,0.60)", "rgba(235,235,245,0.30)"),
    android: {
      light: "rgba(23,23,23,0.38)",
      dark: "rgba(237,237,237,0.38)",
    },
  },
  /** The wash behind a destructive glyph (12% of the destructive colour). */
  destructiveWash: {
    ios: dynamic("rgba(204,0,20,0.12)", "rgba(255,105,97,0.18)"),
    android: { light: "rgba(186,26,26,0.12)", dark: "rgba(255,180,171,0.16)" },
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
    ios: dynamic("#E5E5EA", "#2C2C2E"),
    android: { light: "#E5E5E5", dark: "#2C2C2C" },
  },
  bubbleIn: {
    ios: dynamic("#FFFFFF", "#262626"),
    android: { light: "#EEEEEE", dark: "#1F1F1F" },
  },
  bubbleInForeground: {
    ios: system("label", "#000000", "#FFFFFF"),
    android: { light: "#171717", dark: "#EDEDED" },
  },
  /** An outgoing bubble is the accent, with the opposite neutral for its text. */
  bubbleOut: chosen(ACCENT),
  bubbleOutForeground: chosen(ON_ACCENT),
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
    android: accentWash("0.10"),
  },
  /** The same on a primary-filled control: the on-primary colour at 10%. */
  pressedOnPrimary: {
    ios: dynamic("rgba(255,255,255,0.16)", "rgba(10,10,10,0.16)"),
    android: { light: "rgba(255,255,255,0.10)", dark: "rgba(10,10,10,0.10)" },
  },
} as const satisfies Record<string, TokenSpec>;

export type TokenName = keyof typeof TOKENS;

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
 * The avatar's monogram: initials on one grey, as the system's own monograms
 * are, the same pair for everyone and on both platforms (C135, ui.md section
 * 1.2). There is no per-person colour. The text also reads as a sender's name
 * on the incoming bubble.
 */
export const AVATAR: AvatarTintSpec = tint(
  { light: "#E5E5EA", dark: "#3A3A3C" },
  { light: "#3C3C43", dark: "#EBEBF5" },
);

/**
 * The colours a person can give a Space icon, in the order of the contract's
 * `GROUP_ICON_COLORS`. They are the person's content, not the app's brand
 * (C135), so they keep their hues and are a palette of their own, apart from
 * the avatar and the accent. Light is a pale fill with dark text, dark a deep
 * fill with pale text.
 */
export const SPACE_ICON_TINTS: readonly AvatarTintSpec[] = [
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

/**
 * Google's sign-in button artwork, in Google's two published themes: a white
 * button with a dark label and a dark one with a pale label, with the
 * four-colour "G". These are Google's brand colours, not the app's tokens, and
 * they live here only so that no hex colour is written in a component.
 */
export const GOOGLE_BUTTON = {
  light: { fill: "#FFFFFF", ink: "#1F1F1F", edge: "#747775" },
  dark: { fill: "#131314", ink: "#E3E3E3", edge: "#8E918F" },
  logo: {
    blue: "#4285F4",
    green: "#34A853",
    yellow: "#FBBC05",
    red: "#EA4335",
  },
} as const;

/**
 * The linked apps' brand colours, as their logos draw them (C137: linked apps
 * show their real logos). They are the brands' own, not the app's tokens, and
 * they live here only so that no hex colour is written in a component; the
 * logos' shapes are in `components/brandArt.ts`.
 */
export const BRAND_COLORS = {
  white: "#FFFFFF",
  whatsapp: "#25D366",
  messenger: ["#0099FF", "#A033FF", "#FF5280", "#FF7061"],
  instagram: ["#FDF497", "#FD5949", "#D6249F", "#285AEB"],
} as const;
