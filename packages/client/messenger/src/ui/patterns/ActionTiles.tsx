import { controlLook } from "../controls/look";
import type { IconName } from "../icons";
import type { ActionTone } from "../primitives/vocabulary";
import { useTheme } from "../theme/useTheme";
import { AndroidTiles, IosTiles, type TileLook } from "./native/tiles";

/** One action under a profile: its glyph and its word. */
export type ActionTile = {
  key: string;
  label: string;
  icon: IconName;
  tone?: ActionTone;
  onPress: () => void;
  disabled?: boolean;
  /**
   * Its action waits on the profile's read (C146): the tile is drawn, its glass from the first frame, with its glyph and
   * label in ink. A tile that does not wait (Invite, Share) is drawn whole from the first frame and never changes.
   */
  pending?: boolean;
  /** What a screen reader says when the label is not enough: "Open WhatsApp". */
  accessibilityLabel?: string;
};

export type ActionTilesProps = { actions: readonly ActionTile[] };

/** A tile's look: a quiet (secondary) control with its glyph. */
export function tileLook(action: r<ActionTile>): TileLook {
  return {
    ...controlLook({ ...action, emphasis: "secondary" }),
    key: action.key,
    icon: action.icon,
  };
}

/**
 * A profile's actions as equal tiles in a row under its photo, on both
 * platforms (§0 R-13, R3-36): each tile is its glyph at the icon button role
 * (R3-38) over its label in the normal supporting size (R3-37). Both
 * platforms: a flat tile in the surface's inset grey with the card's corners
 * (iOS a plain button on that fill, with no glass, rim or shadow, AD1-1;
 * Android M3's tonal button). A destructive action is red; a disabled one is
 * the one pale disabled fill with the disabled label, quieter than every
 * enabled tile (AD1-3).
 */
export function ActionTiles(props: r<ActionTilesProps>) {
  const theme = useTheme();
  const looks = props.actions.map(tileLook);
  return theme.platform === "android" ? (
    <AndroidTiles looks={looks} />
  ) : (
    <IosTiles looks={looks} />
  );
}
