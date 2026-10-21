import {
  GROUP_ICON_COLORS,
  GROUP_ICON_GLYPHS,
  GroupIcon,
  type GroupIconRead,
} from "@common/contracts/http/group-icons";
import type { IconName } from "../../ui/icons";

/**
 * A Space icon as the screens draw it: a glyph from the icon table on one of
 * the theme's Space icon tints, or on the neutral grey (`tone` null) when the
 * colour is one this app does not know.
 */
export type SpaceIconLook = {
  readonly icon: IconName;
  readonly tone: number | null;
};

const GLYPH_LABELS: Record<(typeof GROUP_ICON_GLYPHS)[number], string> = {
  space: "Layers",
  home: "Home",
  heart: "Heart",
  work: "Briefcase",
  school: "School",
  star: "Star",
  travel: "Plane",
  trophy: "Trophy",
  music: "Headphones",
  games: "Game controller",
  food: "Food",
  pets: "Paw",
};

const COLOR_LABELS: Record<(typeof GROUP_ICON_COLORS)[number], string> = {
  blue: "Blue",
  orange: "Orange",
  green: "Green",
  purple: "Purple",
  red: "Red",
  teal: "Teal",
};

/** The glyphs to choose from; each key is also its name in the icon table. */
export const GLYPH_OPTIONS = GROUP_ICON_GLYPHS.map((key) => ({
  key,
  icon: key,
  label: GLYPH_LABELS[key],
}));

/** The colours to choose from; a colour's tone is its place in the theme's Space icon tints (`SPACE_ICON_TINTS`). */
export const COLOR_OPTIONS = GROUP_ICON_COLORS.map((key, tone) => ({
  key,
  tone,
  label: COLOR_LABELS[key],
}));

// What an installed app draws for a glyph or colour a newer server added: the Space glyph, and the
// neutral grey rather than any colour, since a colour it does not know is not one to guess (C135).
const FALLBACK_GLYPH: IconName = "space";
const FALLBACK_TONE = null;

/** The icon a Space has chosen, or null for none; a glyph or colour this app does not know is drawn by default. */
export function iconLook(
  icon: r<GroupIconRead> | null | undefined,
): SpaceIconLook | null {
  if (icon === null || icon === undefined) return null;
  const glyph = GLYPH_OPTIONS.find((option) => option.key === icon.glyph);
  const color = COLOR_OPTIONS.find((option) => option.key === icon.color);
  return {
    icon: glyph?.icon ?? FALLBACK_GLYPH,
    tone: color?.tone ?? FALLBACK_TONE,
  };
}

/** What the picker offers: a glyph key and a colour key (the kit picker's `SpaceIconChoice`). */
type Choice = { glyph: string; color: string };

/**
 * Hands on what the picker chose: no icon, or the icon its options name (a
 * picker offers only the contract's glyphs and colours, so anything else is
 * not acted on).
 */
export function chooseIcon(
  choice: r<Choice> | null,
  apply: (icon: r<GroupIcon> | null) => void,
): void {
  if (choice === null) apply(null);
  else if (GroupIcon.allows(choice)) apply(choice);
}
