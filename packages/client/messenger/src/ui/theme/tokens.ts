import { COLOR_ROLES } from "./colors";
import { SPACE_ICON_COLOURS } from "./reference";
import { both, type Pair, type TokenSpec } from "./spec";

export { BRAND_COLORS, GOOGLE_BUTTON } from "./reference";

const { content } = COLOR_ROLES;

export type AvatarTintSpec = {
  readonly background: TokenSpec;
  readonly text: TokenSpec;
};

/**
 * The avatar's monogram: initials on one grey, the same pair for everyone and
 * on both platforms (C135); the text also reads as a sender's name on the
 * incoming bubble.
 */
export const AVATAR: AvatarTintSpec = {
  background: content.avatarFill,
  text: content.avatarInitials,
};

/** The colours a person can give a Space icon, in the order of the contract's `GROUP_ICON_COLORS`. */
export const SPACE_ICON_TINTS: readonly AvatarTintSpec[] =
  SPACE_ICON_COLOURS.map((colour: r<{ fill: Pair; text: Pair }>) => ({
    background: both(colour.fill),
    text: both(colour.text),
  }));
