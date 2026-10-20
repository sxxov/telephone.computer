import { COLOR_ROLES } from "./colors";
import { SPACE_ICON_COLOURS } from "./reference";
import { both, type Pair, type TokenSpec } from "./spec";

export { BRAND_COLORS, GOOGLE_BUTTON } from "./reference";

const { surface, text, accent, status, line, state, scrim, content } =
  COLOR_ROLES;

/**
 * @deprecated The shadcn-style token names of theme v1, kept until UL-30 so
 * every screen builds: each is one of the semantic roles (`colors.ts`), by
 * the same object, so a token and its role are the same colour. Kit
 * components read the roles (`theme.color`). A screen that drew a token over
 * the wrong surface now gets the ladder's answer (§0 R-1, R-2): `card` is
 * lighter than `background` on both platforms, and iOS greys are neutral.
 */
export const TOKENS = {
  background: surface.screen.base,
  foreground: text.primary,
  card: surface.screen.raised,
  muted: surface.screen.inset,
  mutedForeground: text.secondary,
  primary: accent.fill,
  primaryForeground: text.onAccent,
  secondary: surface.screen.inset,
  secondaryForeground: text.primary,
  accent: surface.screen.inset,
  container: state.selected,
  accentForeground: text.primary,
  destructive: status.destructive,
  border: line.separator,
  ring: accent.fill,
  backgroundList: surface.plain,
  backgroundGrouped: surface.screen.base,
  cardGrouped: surface.screen.raised,
  popover: surface.modal.base,
  floating: surface.screen.inset,
  subtle: text.tertiary,
  disabled: state.disabledFill,
  disabledForeground: text.disabled,
  destructiveWash: status.destructiveWash,
  failure: status.failure,
  offline: status.offline,
  scrim: scrim.modal,
  mediaScrim: scrim.media,
  photoPlaceholder: content.photoPlaceholder,
  bubbleIn: surface.screen.raised,
  bubbleInForeground: text.primary,
  bubbleOut: accent.fill,
  bubbleOutForeground: text.onAccent,
  fixedForeground: text.onMedia,
  networkWhatsapp: content.networkWhatsapp,
  networkInstagram: content.networkInstagram,
  networkMessenger: content.networkMessenger,
  pressed: state.pressed,
  pressedOnPrimary: state.pressedOnAccent,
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
