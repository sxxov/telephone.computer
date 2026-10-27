import type { Pair } from "./spec";

/**
 * The reference palette: every raw colour the app writes down, and the only
 * file that writes one. It is private to the theme: components read the
 * semantic roles in `colors.ts`, never these.
 *
 * Greys are pure greyscale on both platforms (§0 R-2), so they are written as
 * a grey level and turned into a colour here: one value in red, green and blue.
 */
function grey(level: number): string {
  const channel = level.toString(16).toUpperCase().padStart(2, "0");
  return `#${channel}${channel}${channel}`;
}

/** A pure grey at some alpha (two decimals), for a colour laid over whatever is under it. */
function greyAlpha(level: number, alpha: number): string {
  return `rgba(${String(level)},${String(level)},${String(level)},${alpha.toFixed(2)})`;
}

function pair(light: string, dark: string): Pair {
  return { light, dark };
}

/** The tones each platform draws its greys from. */
export type Tone =
  | "plain"
  | "page"
  | "raised"
  | "fill"
  | "sheet"
  | "sheetRaised"
  | "sheetFill"
  | "selected"
  | "pressed"
  | "label"
  | "secondaryLabel"
  | "tertiaryLabel"
  | "disabledLabel"
  | "separator"
  | "disabledFill"
  | "placeholder";

/**
 * The surface ladder (ui-library.md §5.5, §0 R-1): a raised surface is
 * lighter than what it sits on, in light and in dark. A screen's page holds
 * raised groups and inset fills; a sheet is the page tone in light and a step
 * up in dark, with its own raised and inset steps. Shared by both platforms,
 * except iOS's light page and its plain chat list.
 */
const LADDER = {
  page: pair(grey(242), grey(0)),
  raised: pair(grey(255), grey(28)),
  fill: pair(grey(226), grey(38)),
  sheet: pair(grey(242), grey(28)),
  sheetRaised: pair(grey(255), grey(41)),
  sheetFill: pair(grey(226), grey(49)),
  selected: pair(grey(220), grey(51)),
  placeholder: pair(grey(229), grey(44)),
} as const;

/**
 * iOS's tones: neutral stand-ins for the system's grey colours, which lean
 * blue (systemGroupedBackground #F2F2F7, secondaryLabel 60,60,67, the fills
 * 118,118,128). The label is the system's own, already black and white.
 */
export const IOS_TONES: Record<Tone, Pair> = {
  ...LADDER,
  plain: pair(grey(255), grey(0)),
  pressed: pair(grey(229), grey(58)),
  label: pair(grey(0), grey(255)),
  // The system's secondary label is 0.60 over white, 3.4:1; 0.78 reads at 4.5:1 on every fill.
  secondaryLabel: pair(greyAlpha(60, 0.78), greyAlpha(235, 0.6)),
  tertiaryLabel: pair(greyAlpha(60, 0.3), greyAlpha(235, 0.3)),
  disabledLabel: pair(greyAlpha(60, 0.6), greyAlpha(235, 0.3)),
  separator: pair(greyAlpha(60, 0.29), greyAlpha(84, 0.65)),
  disabledFill: pair(greyAlpha(120, 0.16), greyAlpha(120, 0.32)),
};

/** What Increase Contrast draws on iOS for the text tones that are not system colours. */
export const IOS_HIGH_CONTRAST: Partial<Record<Tone, Pair>> = {
  secondaryLabel: pair(greyAlpha(60, 0.92), greyAlpha(235, 0.85)),
};

/**
 * Android's tones: a monochrome Material 3 scheme (C135) on the same ladder.
 * The light page is surfaceContainer (#EEEEEE) and raised content
 * surfaceContainerLowest (white), as Google's Settings draws it; Android has
 * no plain page of its own, so a full-bleed list sits on the page. Pressed is
 * M3's state layer: the foreground at 10%.
 */
export const ANDROID_TONES: Record<Tone, Pair> = {
  ...LADDER,
  page: pair(grey(238), grey(0)),
  sheet: pair(grey(238), grey(28)),
  plain: pair(grey(238), grey(0)),
  pressed: pair(greyAlpha(23, 0.1), greyAlpha(237, 0.1)),
  label: pair(grey(23), grey(237)),
  secondaryLabel: pair(grey(74), grey(163)),
  tertiaryLabel: pair(grey(115), grey(138)),
  disabledLabel: pair(greyAlpha(23, 0.38), greyAlpha(237, 0.38)),
  separator: pair(grey(202), grey(51)),
  disabledFill: pair(greyAlpha(23, 0.12), greyAlpha(237, 0.12)),
};

/**
 * The accent (C135): near-black on white and near-white on black, with the
 * opposite neutral for what is drawn on it; a grey, so it is also what a
 * `@expo/ui` host seeds from.
 */
export const ACCENT = pair(grey(23), grey(237));
export const ON_ACCENT = pair(grey(255), grey(10));
/**
 * The person's own messages (C144): the accent and its opposite neutral in
 * light; in dark a mid-dark step of the grey ladder (between the raised
 * #292929 and the tertiary label) with light text, never the near-white
 * accent, which made them the brightest thing on a dim page (AD0-69).
 */
export const BUBBLE_MINE = pair(grey(23), grey(64));
export const ON_BUBBLE_MINE = pair(grey(255), grey(237));

/** A quieter line on the accent fill (the count in the chosen pill, AD0-38): the accent's own ink, set back. */
export const ON_ACCENT_SECONDARY = pair(
  greyAlpha(255, 0.7),
  greyAlpha(10, 0.6),
);
/** Text on a fill that is the same in light and dark: a network badge, the time on a photo. */
export const ON_MEDIA = pair(grey(255), grey(255));

/** A press on an accent fill: the colour drawn on it, at 16% on iOS and M3's 10% on Android. */
export const PRESSED_ON_ACCENT = {
  ios: pair(greyAlpha(255, 0.16), greyAlpha(10, 0.16)),
  android: pair(greyAlpha(255, 0.1), greyAlpha(10, 0.1)),
} as const;

/** The dim behind a modal sheet or dialog, and the pill behind the time on a photo. */
export const SCRIM = pair(greyAlpha(0, 0.32), greyAlpha(0, 0.5));
export const MEDIA_SCRIM = pair(greyAlpha(0, 0.55), greyAlpha(0, 0.55));

/** The avatar monogram: one grey and its initials, the same on both platforms (C135). */
export const MONOGRAM = {
  fill: pair(grey(229), grey(58)),
  initials: pair(grey(60), grey(235)),
} as const;

/**
 * The colours that carry meaning keep their hue. iOS's system red is 3.4:1 on
 * white, so its light value is darker; each has an Increase Contrast pair.
 */
export const STATUS = {
  destructive: {
    ios: pair("#CC0014", "#FF6961"),
    iosHigh: pair("#A3000F", "#FF9C95"),
    android: pair("#BA1A1A", "#FFB4AB"),
  },
  destructiveWash: {
    ios: pair("rgba(204,0,20,0.12)", "rgba(255,105,97,0.18)"),
    android: pair("rgba(186,26,26,0.12)", "rgba(255,180,171,0.16)"),
  },
  failure: {
    ios: pair("#B42318", "#FF8A80"),
    iosHigh: pair("#8F1A10", "#FFA399"),
    android: pair("#BA1A1A", "#FFB4AB"),
  },
  offline: {
    ios: pair("#8F5400", "#FFB454"),
    iosHigh: pair("#6E4000", "#FFCB85"),
    android: pair("#8F5400", "#FFB454"),
  },
} as const;

/** The network badges keep their identifying colours (ui.md 1.2). */
export const NETWORK = {
  whatsapp: pair("#168A4A", "#168A4A"),
  instagram: pair("#C1356F", "#C1356F"),
  messenger: pair("#0A6CF0", "#0A6CF0"),
} as const;

/**
 * The colours a person can give a Space icon, in the order of the contract's
 * `GROUP_ICON_COLORS`: the person's content, not the app's brand (C135), so
 * they keep their hues. Light is a pale fill with dark text, dark a deep fill
 * with pale text.
 */
export const SPACE_ICON_COLOURS: readonly {
  readonly fill: Pair;
  readonly text: Pair;
}[] = [
  { fill: pair("#E4ECF7", "#1F3047"), text: pair("#24456E", "#B9D1F2") },
  { fill: pair("#F6E7DC", "#46301F"), text: pair("#7A3E14", "#F0C9A8") },
  { fill: pair("#E3F1E6", "#1E3A26"), text: pair("#1F5A2E", "#B4DFBF") },
  { fill: pair("#EFE5F5", "#3A2748"), text: pair("#5A2D78", "#DCC0EE") },
  { fill: pair("#F5E9E9", "#472626"), text: pair("#7A2323", "#EFBFBF") },
  { fill: pair("#E6EEF0", "#1F3A40"), text: pair("#21505A", "#B5DAE2") },
];

/**
 * Google's sign-in button artwork, in Google's two published themes, with the
 * four-colour "G": Google's brand colours, not the app's roles.
 */
export const GOOGLE_BUTTON = {
  /** Between the G and the words, as Google's own button sets them. */
  gap: 10,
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
 * The linked apps' brand colours, as their logos draw them (C137): the brands'
 * own, not the app's roles; the logos' shapes are in `identity/art/brandShapes.ts`.
 */
export const BRAND_COLORS = {
  white: "#FFFFFF",
  whatsapp: "#25D366",
  messenger: ["#0099FF", "#A033FF", "#FF5280", "#FF7061"],
  instagram: ["#FDF497", "#FD5949", "#D6249F", "#285AEB"],
} as const;
