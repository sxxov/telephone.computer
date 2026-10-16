import type { SourceNetwork } from "@common/contracts/source";

/**
 * The colour roles every component reads. Each platform fills them from its
 * own system palette: iOS from the system colours with the teal tint, Android
 * from a Material 3 tonal palette seeded from the same teal (C127).
 */
export type Colors = {
  /** Behind inset grouped lists and sheets. */
  page: string;
  /** Behind full-bleed lists. */
  pageList: string;
  /** Grouped cells, cards and incoming bubbles. */
  surface: string;
  /** The opaque stand-in for a glass control or bar. */
  surfaceFloating: string;
  /** The opaque stand-in for a glass sheet. */
  surfaceSheet: string;
  /** Search capsules and other quiet fills. */
  fill: string;
  label: string;
  /** Meets 4.5:1 on every page and surface colour, unlike the system's 0.60. */
  labelSecondary: string;
  /** Decoration only (chevrons, disabled glyphs), never text. */
  labelTertiary: string;
  separator: string;
  tint: string;
  onTint: string;
  tintContainer: string;
  onTintContainer: string;
  /** The Android tonal button and icon-button container. */
  tonal: string;
  onTonal: string;
  /** Destructive actions. */
  destructive: string;
  /** Status text for a failure. */
  error: string;
  warning: string;
  disabledFill: string;
  disabledLabel: string;
  /** The dim behind a confirmation or a modal sheet. */
  scrim: string;
  bubbleIn: string;
  onBubbleIn: string;
  bubbleOut: string;
  onBubbleOut: string;
  /** Behind a photo that has not drawn, and where it could not. */
  photoPlaceholder: string;
  /** The translucent dark pill on a photo, for the time over it. */
  mediaScrim: string;
  network: Record<SourceNetwork, string>;
};

/** Network badge fills; the badge glyphs are generic, never the real logos. */
const NETWORK_COLORS: Record<SourceNetwork, string> = {
  whatsapp: "#168A4A",
  instagram: "#C1356F",
  facebook_messenger: "#0A6CF0",
};

/** The same on both platforms (ui.md section 1.2). */
const PHOTO_PLACEHOLDER = "#D9E0E6";
const MEDIA_SCRIM = "rgba(0,0,0,0.55)";

export const IOS_COLORS: Colors = {
  page: "#F2F2F7",
  pageList: "#FFFFFF",
  surface: "#FFFFFF",
  surfaceFloating: "#E5E5EA",
  surfaceSheet: "#FAFBFC",
  fill: "rgba(120,120,128,0.12)",
  label: "#000000",
  labelSecondary: "rgba(60,60,67,0.75)",
  labelTertiary: "rgba(60,60,67,0.30)",
  separator: "rgba(60,60,67,0.18)",
  tint: "#0B6F78",
  onTint: "#FFFFFF",
  tintContainer: "#DDF0F1",
  onTintContainer: "#000000",
  tonal: "#DDF0F1",
  onTonal: "#000000",
  destructive: "#CC0014",
  error: "#B42318",
  warning: "#8F5400",
  disabledFill: "rgba(120,120,128,0.16)",
  disabledLabel: "rgba(60,60,67,0.60)",
  scrim: "rgba(0,0,0,0.32)",
  bubbleIn: "#FFFFFF",
  onBubbleIn: "#000000",
  bubbleOut: "#0B6F78",
  onBubbleOut: "#FFFFFF",
  photoPlaceholder: PHOTO_PLACEHOLDER,
  mediaScrim: MEDIA_SCRIM,
  network: NETWORK_COLORS,
};

export const ANDROID_COLORS: Colors = {
  page: "#F5FAFB",
  pageList: "#F5FAFB",
  surface: "#E9EFF0",
  surfaceFloating: "#E3E9EA",
  surfaceSheet: "#EFF5F6",
  fill: "#E3E9EA",
  label: "#171D1E",
  labelSecondary: "#3F484A",
  labelTertiary: "#6F797A",
  separator: "#BEC8CA",
  tint: "#006971",
  onTint: "#FFFFFF",
  tintContainer: "#9EF0F8",
  onTintContainer: "#002023",
  tonal: "#CDE7EA",
  onTonal: "#171D1E",
  destructive: "#BA1A1A",
  error: "#BA1A1A",
  warning: "#8F5400",
  disabledFill: "rgba(23,29,30,0.12)",
  disabledLabel: "rgba(23,29,30,0.38)",
  scrim: "rgba(0,0,0,0.32)",
  bubbleIn: "#E9EFF0",
  onBubbleIn: "#171D1E",
  bubbleOut: "#006971",
  onBubbleOut: "#FFFFFF",
  photoPlaceholder: PHOTO_PLACEHOLDER,
  mediaScrim: MEDIA_SCRIM,
  network: NETWORK_COLORS,
};

export type AvatarTint = { background: string; text: string };

/** Initials on a light tint; a person or chat keeps one pair (see Avatar). */
export const AVATAR_TINTS: readonly AvatarTint[] = [
  { background: "#E4ECF7", text: "#24456E" },
  { background: "#F6E7DC", text: "#7A3E14" },
  { background: "#E3F1E6", text: "#1F5A2E" },
  { background: "#EFE5F5", text: "#5A2D78" },
  { background: "#F5E9E9", text: "#7A2323" },
  { background: "#E6EEF0", text: "#21505A" },
];
