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
  | "floating"
  | "sheetFill"
  | "canvas"
  | "bubble"
  | "reply"
  | "quiet"
  | "barRaised"
  | "barRaisedSheet"
  | "barConversation"
  | "onFill"
  | "platePage"
  | "plateCard"
  | "plateInset"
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
 *
 * Few steps, each one the eye separates (AD0-13): an inset fill differs from
 * the raised surface it sits on by about 1.3:1 in both appearances (a field on
 * a card in dark was 1.11:1), and the one highlight step (a chosen item, an
 * accent tile, a pressed iOS row) sits 10 levels past the fill. The photo
 * placeholder and the avatar monogram are the fill, so a pressed row never
 * hides an avatar. Dark mode's steps stop at 58, where secondary text and the
 * reds still read at 4.5:1 on every one of them.
 */
const LADDER = {
  page: pair(grey(242), grey(0)),
  raised: pair(grey(255), grey(28)),
  fill: pair(grey(226), grey(48)),
  sheet: pair(grey(242), grey(28)),
  sheetRaised: pair(grey(255), grey(38)),
  // A dialog or any container that floats over the page and its cards (R2-2): the top of the ladder in both looks, never
  // darker than the cards under it; Android's page tone in light is below the cards, so a dialog on `sheet` was a slab.
  floating: pair(grey(255), grey(48)),
  sheetFill: pair(grey(226), grey(56)),
  // A control on an inset fill (AD2-1): the quiet fill it would draw is the container's own grey there, so it takes
  // this one, set apart from every inset fill by the same 1.2:1 or more, white in light and a step up in dark.
  onFill: pair(grey(255), grey(68)),
  selected: pair(grey(216), grey(58)),
  placeholder: pair(grey(226), grey(48)),
  // The conversation's three-step ladder (OWN-4, C145): the same order in both looks, lightest on top. The canvas is the
  // timeline's page (the grouped-list step: system gray5 made pure in light), a bubble is one step up (gray6), and a
  // reply (a suggestion, the quote of a message already replied to, the reply sheet's option rows) is the top step:
  // white in light, #303030 in dark. Each step is about 4.5 L* from the next in light and 7 in dark.
  canvas: pair(grey(229), grey(0)),
  bubble: pair(grey(242), grey(28)),
  reply: pair(grey(255), grey(48)),
  // A quiet fill that sits on the canvas (the message field, a letter avatar, the reply strip): the canvas is #E5E5E5 in
  // light, so the inset grey (#E2E2E2) was 1.1 L* from it and nearly invisible (UL-67-OWN5-android-1). This step is 4.5 L*
  // below the canvas, the ladder's own spacing, and a notch darker than the bubble above it; in dark it is the inset grey
  // already (#303030 on #000), which reads.
  quiet: pair(grey(217), grey(48)),
  // The tone of a top app bar while content is under it (OWN-8): one step lighter than the page it sits on, in both
  // looks. In light that is the owner's own #F2F2F2 over Android's #EEEEEE page, well short of the white of raised cards
  // (so the bar's foot still reads against a card under it); #F8F8F8 was the near-white band the owner rejected (T5,
  // UL-73-SPACE-4 New 3). In dark the bar is the sheets' raised grey (a notch above the cards on the page).
  barRaised: pair(grey(242), grey(38)),
  // On a sheet's page: light as above; dark the step past the sheet's groups.
  barRaisedSheet: pair(grey(248), grey(48)),
  // On the conversation's canvas: the bubble step in light (one above the canvas); in dark the screen bar's #262626,
  // not the bubble's #1C1C1C, which an incoming bubble sliding under the bar would merge into (UL-64-OWN-8 check).
  barConversation: pair(grey(242), grey(38)),
  // The plate of an avatar with no photo is one step lighter than the surface it is drawn on, whichever look, on a screen and
  // in a sheet alike: on a grey page or a quiet fill it is white in light; on a white card it is the system's monogram grey,
  // the fill (nothing is lighter than white). In dark it is the fill step on a page and a card (#303030, 10 levels from a
  // pressed row's #3A3A3A so it stays visible on one), and on a quiet fill that is that grey itself one step above (#444444).
  platePage: pair(grey(255), grey(48)),
  plateCard: pair(grey(226), grey(48)),
  plateInset: pair(grey(255), grey(68)),
} as const;

/**
 * A disabled control's fill, on both platforms (AD0-10, AD0-112, AD1-8),
 * opaque: quieter than every enabled control and never between the page and
 * the enabled tonal fill, or a disabled primary reads as a secondary with a
 * faint label. In light it is lighter than the page, as far from it as from
 * white, so its capsule is as plain on the page as on a white group: that is
 * the most a fill can separate there (the page is only 1.16:1 from white on
 * Android, 1.12:1 on iOS). In dark it sits nearer the page than the fill does.
 */
const DISABLED_FILL = {
  ios: pair(grey(249), grey(20)),
  android: pair(grey(247), grey(20)),
} as const;

/**
 * iOS's tones: neutral stand-ins for the system's grey colours, which lean
 * blue (systemGroupedBackground #F2F2F7, secondaryLabel 60,60,67, the fills
 * 118,118,128). The label is the system's own, already black and white.
 */
export const IOS_TONES: Record<Tone, Pair> = {
  ...LADDER,
  plain: pair(grey(255), grey(0)),
  // A pressed row takes the highlight step, a step past the fill, as the system's own row highlight is.
  pressed: LADDER.selected,
  label: pair(grey(0), grey(255)),
  // The system's secondary label is 0.60 over white, 3.4:1; 0.78 reads at 4.5:1 on every fill.
  secondaryLabel: pair(greyAlpha(60, 0.78), greyAlpha(235, 0.6)),
  tertiaryLabel: pair(greyAlpha(60, 0.3), greyAlpha(235, 0.3)),
  disabledLabel: pair(greyAlpha(60, 0.6), greyAlpha(235, 0.3)),
  separator: pair(greyAlpha(60, 0.29), greyAlpha(84, 0.65)),
  disabledFill: DISABLED_FILL.ios,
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
  disabledFill: DISABLED_FILL.android,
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
 * light; in dark the ladder's highlight step (#3A3A3A, clearly above the
 * incoming bubble's raised #1C1C1C) with light text, never the near-white
 * accent, which made them the brightest thing on a dim page (AD0-69).
 */
export const BUBBLE_MINE = pair(grey(23), LADDER.selected.dark);
export const ON_BUBBLE_MINE = pair(grey(255), grey(237));

/** The label on the filled destructive control on iOS: white in both appearances (AD4-7). */
export const ON_DESTRUCTIVE_IOS = pair(grey(255), grey(255));

/**
 * The band behind a selected message in Android's selection mode (C137): the
 * inset grey in light; in dark a faint lift from the black page, below the
 * incoming bubble's raised step and the reactions capsule, because a raised
 * thing is lighter than what it sits on (AD4-18).
 */
export const SELECTED_BAND = pair(grey(226), grey(18));

/**
 * Material 3's inverse surface (OWN-1, C145): a transient notice on Android (the snackbar) is neutral grey, never the
 * primary fill of the buttons beside it (#171717 in light, #EDEDED in dark, which the notice used to equal). Its words
 * and its action read at 4.5:1 or more on it: the action is M3's inversePrimary, the quieter step of the same grey.
 */
export const INVERSE = {
  surface: pair(grey(49), grey(227)),
  onSurface: pair(grey(242), grey(48)),
  action: pair(grey(198), grey(94)),
} as const;

/**
 * A skeleton placeholder (OWN-6, C145) stands for ink, so it takes ink's direction (T14): the label colour at 10 % in
 * light, 14 % in dark, over whatever surface it is on. A pure grey, never a surface step of its own. The shimmer's
 * band lifts it, by about 8 L* in light and 10 in dark: white laid over the placeholder, at the peak strength that
 * makes that lift on the page's white (light) or on the dark raised grey; the sweep's easing never rests on the peak, so the peak is drawn at full strength in light (the lift measured about 5 L* at 0.8, the spec asks for 8) and 0.2 in dark. The band is a gradient the shimmer draws
 * with SVG, which takes a plain colour and an opacity, never a dynamic colour: so it is white at `band`'s opacity.
 */
export const SKELETON = {
  ink: {
    ios: pair(greyAlpha(0, 0.1), greyAlpha(255, 0.14)),
    android: pair(greyAlpha(23, 0.1), greyAlpha(237, 0.14)),
  },
  band: { color: "#FFFFFF", opacity: { light: 1, dark: 0.2 } },
} as const;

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
/**
 * The dim of a catalogue sample (AD4-9): a sheet drawn in a box of its own on
 * the page it is catalogued on, not over a conversation, needs only a trace of
 * the modal scrim to read against. The modal scrim itself turned the box into
 * a heavy mid-grey slab round a sheet that is nearly white.
 */
export const SCRIM_SAMPLE = pair(greyAlpha(0, 0.1), greyAlpha(0, 0.3));

/**
 * The avatar monogram: one grey and its initials, the same on both platforms
 * (C135). The grey is the ladder's fill, a step away from the highlight a
 * pressed row takes (AD0-13).
 */
export const MONOGRAM = {
  fill: LADDER.fill,
  initials: pair(grey(60), grey(235)),
} as const;

/**
 * The colours that carry meaning keep their hue. iOS has one red per
 * appearance (AD0-4): the system red's own hue, as dark (light) or as light
 * (dark) as reads at 4.5:1 on every surface and highlight, since app-drawn
 * red text sits in rows; "failure" is that red. Each has an Increase Contrast
 * pair.
 */
const IOS_RED = {
  ios: pair("#B22922", "#FF7870"),
  iosHigh: pair("#96231C", "#FF9C95"),
} as const;

export const STATUS = {
  destructive: { ...IOS_RED, android: pair("#BA1A1A", "#FFB4AB") },
  /**
   * The fill of a filled destructive control (AD4-7): iOS's red is one hue at
   * two depths by job, as the system draws it. Words and glyphs take the
   * light red in dark (`destructive`); the fill takes the same hue deeper, so
   * the white label every iOS filled red carries reads on it (4.6:1; 5.5:1
   * with Increase Contrast). In light the one deep red serves both. Android
   * keeps M3's error colour, with the dark ink of its onError pairing.
   */
  destructiveFill: {
    ios: pair("#B22922", "#D63B33"),
    iosHigh: pair("#96231C", "#C4322B"),
    android: pair("#BA1A1A", "#FFB4AB"),
  },
  destructiveWash: {
    ios: pair("rgba(178,41,34,0.12)", "rgba(255,120,112,0.18)"),
    android: pair("rgba(186,26,26,0.12)", "rgba(255,180,171,0.16)"),
  },
  failure: { ...IOS_RED, android: pair("#BA1A1A", "#FFB4AB") },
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
 * they keep their hues (C144). Light is a soft fill, deep enough to read as a
 * shape on the page (about 1.2:1 against Android's, 1.25:1 against iOS's, 1.4:1
 * against white; AD1-15), with dark text; dark is a clear, saturated mid-tone
 * of the same hue with pale text, never a muddy brown, maroon or navy (AD0-60).
 */
export const SPACE_ICON_COLOURS: readonly {
  readonly fill: Pair;
  readonly text: Pair;
}[] = [
  { fill: pair("#CBDBF3", "#2960AE"), text: pair("#24456E", "#CCE1FF") },
  { fill: pair("#F5D3C0", "#AA470E"), text: pair("#7A3E14", "#FFDFCC") },
  { fill: pair("#BCE4C6", "#2E7A45"), text: pair("#1F5A2E", "#CCFFDB") },
  { fill: pair("#E7D3F0", "#733B9B"), text: pair("#5A2D78", "#EACCFF") },
  { fill: pair("#F4D1DA", "#A3334F"), text: pair("#7A2323", "#FFCCD9") },
  { fill: pair("#BAE1E5", "#20777E"), text: pair("#21505A", "#CCFBFF") },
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
